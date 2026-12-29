#include "api_evidence.hpp"
#include "artifact.hpp"
#include "checkit.hpp"
#include <algorithm>
#include <cctype>
#include <cmath>
#include <set>

namespace checkit {
namespace {
void require(bool ok, const std::string &what) {
  if (!ok)
    throw std::runtime_error("Missing or invalid evidence: " + what);
}
// An index identifies the planned test or viewport, even if names coincide.
using Coverage = std::set<std::pair<std::string, size_t>>;

void verifyDigests(const Json &pair, size_t length) {
  require(pair.is_object() && pair.size() == 2, "paired source identifiers");
  for (auto side : {"baseline", "candidate"}) {
    auto &hash = pair.at(side).get_ref<const std::string &>();
    require(hash.size() == length &&
                hash.find_first_not_of("0123456789abcdef") == std::string::npos,
            "source identifier");
  }
}

void verifyCommits(const Json &run, const Json &commits) {
  verifyDigests(commits, 40);
  for (auto side : {"baseline", "candidate"}) {
    auto ref = run.at(std::string(side) + "Ref").get<std::string>();
    if (ref.size() == 40 &&
        ref.find_first_not_of("0123456789abcdefABCDEF") == std::string::npos) {
      std::transform(ref.begin(), ref.end(), ref.begin(),
                     [](unsigned char c) { return std::tolower(c); });
      require(commits.at(side) == ref, "resolved commit differs from pinned ref");
    }
  }
}

Coverage expected(const Json &run, std::set<std::string> &required) {
  auto &plan = run.at("manifest");
  Coverage keys{{"performance", 0}};
  if (run.value("scenario", "") == "github" ||
      run.value("scenario", "") == "zip")
    required.insert({"Import configuration", "Source intake",
                     "Archive extraction", "Isolated startup"});
  if (run.at("kind") == "web") {
    required.insert({"Browser", "Accessibility", "Visual"});
    if (plan.contains("build")) {
      require(
          plan.at("build") == "typescript" &&
              (run.at("scenario") == "zip" || run.at("scenario") == "github"),
          "isolated website build");
      required.insert("Build");
    }
    for (size_t i = 0; i < plan.at("viewports").size(); i++) {
      for (auto name : {"browser", "accessibility", "visual"})
        keys.emplace(name, i);
    }
  } else {
    required.insert("Functional");
    auto &tests = plan.at("tests");
    for (size_t i = 0; i < tests.size(); i++) {
      keys.emplace("api", i);
      auto &test = tests.at(i);
      bool typed = test.contains("optional") || test.contains("required");
      if (typed || api_evidence::schemaFor(plan, test)) {
        required.insert("Contract");
        keys.emplace("contract", i);
      }
    }
  }
  return keys;
}

void verifyJourney(const Json &obs, const Json &actions) {
  auto &steps = obs.at("steps");
  bool passed = obs.at("errors").empty();
  require(steps.is_array() && actions.is_array() && !actions.empty() &&
              steps.size() <= actions.size() &&
              (!passed || steps.size() == actions.size()),
          "journey steps");
  for (size_t i = 0; i < steps.size(); ++i) {
    auto &step = steps[i];
    auto &action = actions[i];
    require(step.at("selector") == action.at("selector"), "journey selector");
    if (action.contains("click"))
      require(step.at("clicked") == true, "journey click");
    else if (action.contains("fill"))
      require(step.at("filled") == true, "journey input");
    else {
      auto &expected = action.at("text").get_ref<const std::string &>();
      auto &actual = step.at("actual").get_ref<const std::string &>();
      // The runner records normalized visible text for successful assertions.
      require(step.at("expected") == expected &&
                  (!passed || actual == expected),
              "journey text assertion");
    }
  }
}

void verifyAccessibility(const Json &obs) {
  auto &issues = obs.at("violations");
  auto &errors = obs.at("errors");
  require(obs.at("passed").is_number_integer() && obs.at("passed") > 0 &&
              issues.is_array() && issues.size() == errors.size() &&
              obs.at("incomplete").is_array(),
          "accessibility scan");
  for (auto &id : obs.at("incomplete"))
    require(id.is_string() && !id.get_ref<const std::string &>().empty(),
            "incomplete accessibility rule");
  for (size_t i = 0; i < issues.size(); ++i) {
    auto &issue = issues[i];
    auto &impact = issue.at("impact");
    require(
        issue.at("id") == errors[i] && issue.at("count").is_number_integer() &&
            issue.at("count") > 0 &&
            (impact.is_null() || impact == "minor" || impact == "moderate" ||
             impact == "serious" || impact == "critical"),
        "accessibility violation");
  }
}

void verifyVisual(const Json &item, const Json &plan, size_t index) {
  auto &viewport = plan.at("viewports").at(index);
  auto &width = viewport.at("width");
  auto &height = viewport.at("height");
  require(width.is_number_integer() && width >= 320 && width <= 1600 &&
              height.is_number_integer() && height >= 300 && height <= 1000,
          "viewport dimensions");
  auto w = width.get<uint32_t>(), h = height.get<uint32_t>();
  for (auto side : {"baseline", "candidate"})
    require(artifact::screenshot(item.at(side).get_ref<const std::string &>(),
                                 w, h),
            "PNG screenshot for planned viewport");
  auto &pixels = item.at("changedPixels");
  require(pixels.is_number_integer() && pixels >= 0 && pixels <= w * h,
          "changed pixel count");
  double percent = 100.0 * pixels.get<uint32_t>() / (w * h);
  require(item.at("changedPercent").is_number() &&
              item.at("changedPercent") == percent,
          "pixel difference percentage");
  require(item.at("status") ==
              (percent > plan.at("maxChangedPercent") ? "FAIL" : "PASS"),
          "visual finding");
}

void verifyObservation(const Json &item, const Json &run, size_t index,
                       const Json *outputs) {
  const auto &plan = run.at("manifest");
  auto category = item.at("category");
  if (category == "visual")
    return verifyVisual(item, plan, index);
  for (auto side : {"baseline", "candidate"}) {
    require(item.contains(side) && !item.at(side).is_null(),
            "paired observations");
    auto &obs = item.at(side);
    if (category == "performance")
      continue;
    require(obs.at("errors").is_array(), "assertion outcome");
    for (auto &error : obs.at("errors"))
      require(error.is_string() &&
                  !error.get_ref<const std::string &>().empty(),
              "assertion diagnostic");
    if (category == "browser") {
      auto &trace = item.at("traces").at(side).get_ref<const std::string &>();
      require(artifact::trace(trace), "browser trace archive");
      verifyJourney(obs, plan.at("journey").at("steps"));
      if (outputs && (obs.at("errors").empty() || obs.contains("executedSha256")))
        require(obs.at("compiledScriptLoaded") == true &&
                    obs.at("executedSha256") == outputs->at(side),
                "executed script does not match build output");
    } else if (category == "accessibility")
      verifyAccessibility(obs);
    if (!obs.at("errors").empty())
      continue;
    if (category == "api")
      require(api_evidence::functional(obs, plan.at("tests").at(index)),
              "API response or JSON assertions");
    else if (category == "contract") {
      const auto &checks = run.at("checks");
      auto api =
          std::find_if(checks.begin(), checks.end(), [&](const Json &other) {
            return other.at("category") == "api" && other.at("index") == index;
          });
      require(api != checks.end() &&
                  api_evidence::contract(obs, api->at(side), plan, index),
              "contract does not match API response");
    }
  }
  if (category != "performance") {
    auto outcome = !item.at("baseline").at("errors").empty()    ? "INCONCLUSIVE"
                   : !item.at("candidate").at("errors").empty() ? "FAIL"
                                                                : "PASS";
    require(item.at("status") == outcome, "assertion outcome");
  }
}

// Check the original JSON value before narrowing it to the workload counter.
int sampleCount(const Json &value) {
  require(value.is_number_integer() && value >= 0 && value.get<uint64_t>() <= 120,
          "sample count outside workload limits");
  return value.get<int>();
}

// Recompute all reported statistics independently of the worker.
// Missing samples cannot authorize release. Contradictory reports are errors.
bool verifyMetrics(const Json &metrics, const Json &plan, const Json &check) {
  bool complete = true;
  for (auto side : {"baseline", "candidate"}) {
    auto &m = metrics.at(side);
    auto n = sampleCount(m.at("count"));
    auto errors = sampleCount(m.at("errors"));
    require(n <= plan.at("count") && errors <= n && m.at("samples").is_array() &&
                m.at("samples").size() <= 120,
            "sample counts");
    for (auto &value : m.at("samples")) {
      require(value.is_number() && value >= 0, "latency sample");
      const auto ms = value.get<double>();
      require(std::isfinite(ms) && std::round(ms * 1000) / 1000 == ms,
              "latency precision");
    }
    require(n ? m.at("errorPercent") == 100.0 * errors / n
              : m.at("errorPercent").is_null(), "error percentage");
    for (auto field : {"count", "errors"})
      require(check.at(side).at(field) == m.at(field), "performance summary");
    if (m.at("samples").size() != static_cast<size_t>(n)) {
      complete = false;
      continue;
    }
    auto sorted = m.at("samples").get<std::vector<double>>();
    std::sort(sorted.begin(), sorted.end());
    auto percentile = [&](const char *field, int rank, int minimum) {
      auto &reported = m.at(field);
      if (n < minimum)
        require(reported.is_null(), "insufficient samples for percentile");
      else if (reported.is_null())
        complete = false;
      else
        require(reported == sorted[(n * rank + 99) / 100 - 1],
                std::string(field) + " does not match samples");
    };
    percentile("p50", 50, 2);
    percentile("p95", 95, 20);
    percentile("p99", 99, 100);
    if (!m.at("p95").is_null())
      require(check.at(side).at("p95") == m.at("p95"), "performance summary");
    if (n != plan.at("count") || n < 20)
      complete = false;
  }
  if (!complete)
    return false;
  auto &a = metrics.at("baseline");
  auto &b = metrics.at("candidate");
  auto unreliable = [&](const Json &m) {
    return 100.0 * m.at("errors").get<int>() / m.at("count").get<int>() >
           plan.value("maxErrorPercent", 0.0);
  };
  // The runner records milliseconds to three decimal places. Compare the
  // change in whole microseconds so a tie at the budget is reproducible.
  auto micros = [](const Json &m) {
    return std::round(m.at("p95").get<double>() * 1000);
  };
  double delta = (micros(b) - micros(a)) / 1000;
  bool regression =
      unreliable(b) || delta > plan.at("maxP95IncreaseMs").get<double>();
  auto outcome = unreliable(a) ? "INCONCLUSIVE" : regression ? "FAIL" : "PASS";
  require(check.at("status") == outcome,
          "performance decision contradicts samples");
  return true;
}
} // namespace

std::string decision(const Json &run) {
  bool failed = false, incomplete = false;
  auto &plan = run.at("manifest");
  std::set<std::string> required = {"Ingestion", "Configuration", "Preparation",
                                    "Readiness", "Performance",   "Evidence"};
  auto pending = expected(run, required);
  const Json *outputs = nullptr;
  for (auto &s : run.at("stages")) {
    auto name = s.at("name").get<std::string>();
    auto status = s.at("status");
    require(s.at("durationMs").is_number() && s.at("durationMs") >= 0,
            name + " duration");
    if (status == "SKIPPED")
      continue;
    if (name == "Source intake")
      verifyDigests(s.at("archiveDigests"), 64);
    if (name == "Archive extraction" && run.value("scenario", "") == "github")
      verifyCommits(run, s.at("commits"));
    if (name == "Build") {
      require(required.contains(name) && status == "PASS", "website build");
      outputs = &s.at("outputDigests");
      verifyDigests(*outputs, 64);
    }
    require(status == "PASS" || status == "FAIL" || status == "INCONCLUSIVE",
            name + " completion");
    if (status == "INCONCLUSIVE")
      incomplete = true;
    if (status == "FAIL" && name != "Visual")
      failed = true;
    required.erase(name);
  }
  if (!required.empty())
    throw std::runtime_error("Stage not completed: " + *required.begin());
  for (auto &item : run.at("checks")) {
    auto status = item.at("status");
    auto category = item.at("category").get<std::string>();
    auto blocking = item.at("blocking").get<bool>();
    require(item.at("index").is_number_unsigned(), "test index");
    auto index = item.at("index").get<size_t>();
    require(pending.erase({category, index}) == 1,
            "duplicate or unknown " + category + " check");
    require(item.at("name").is_string() && item.at("message").is_string(),
            "check details");
    require(blocking == (category != "visual"), "required check policy");
    if (status == "SKIPPED") {
      incomplete = true;
      continue;
    }
    require(status == "PASS" || status == "FAIL" || status == "INCONCLUSIVE",
            "check status");
    verifyObservation(item, run, index, outputs);
    if (category == "performance" &&
        !verifyMetrics(run.at("metrics"), plan.at("performance"), item))
      incomplete = true;
    if (blocking && status == "FAIL")
      failed = true;
    if (blocking && status == "INCONCLUSIVE")
      incomplete = true;
  }
  if (!pending.empty())
    throw std::runtime_error("Missing check: " + pending.begin()->first);
  if (failed)
    return "FAIL";
  return incomplete ? "INCONCLUSIVE" : "PASS";
}
} // namespace checkit
