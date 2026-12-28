#include "checkit.hpp"
#include <algorithm>
#include <set>

namespace checkit {
namespace {
void require(bool ok, const std::string &what) {
  if (!ok)
    throw std::runtime_error("Missing or invalid evidence: " + what);
}
bool data(const Json &item, const char *key, const char *prefix) {
  return item.contains(key) && item.at(key).is_string() &&
         item.at(key).get_ref<const std::string &>().starts_with(prefix);
}
// An index identifies the planned test or viewport, even if names coincide.
using Coverage = std::set<std::pair<std::string, size_t>>;

Coverage expected(const Json &run, std::set<std::string> &required) {
  auto &plan = run.at("manifest");
  Coverage keys{{"performance", 0}};
  if (run.value("scenario", "") == "github" ||
      run.value("scenario", "") == "zip")
    required.insert({"Import configuration", "Source intake",
                     "Archive extraction", "Isolated startup"});
  if (run.at("kind") == "web") {
    required.insert({"Browser", "Accessibility", "Visual"});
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
      if (plan.contains("openapi")) {
        auto &paths = plan.at("openapi").at("paths");
        auto path = test.at("path").get<std::string>();
        typed |=
            paths.contains(path) && paths.at(path)
                                        .at("get")
                                        .at("responses")
                                        .contains(test.at("status").dump());
      }
      if (typed) {
        required.insert("Contract");
        keys.emplace("contract", i);
      }
    }
  }
  return keys;
}

void verifyObservation(const Json &item, const Json &plan, size_t index) {
  auto category = item.at("category");
  for (auto side : {"baseline", "candidate"}) {
    require(item.contains(side) && !item.at(side).is_null(),
            "paired observations");
    auto &obs = item.at(side);
    if (category == "visual") {
      require(data(item, side, "data:image/png;base64,iVBOR"),
              "PNG screenshot");
      continue;
    }
    if (category == "performance")
      continue;
    require(obs.at("errors").is_array(), "assertion outcome");
    if (category == "browser")
      require(data(item.at("traces"), side, "data:application/zip;base64,UEs"),
              "browser trace");
    if (!obs.at("errors").empty())
      continue;
    if (category == "api")
      require(obs.at("status") == plan.at("tests").at(index).at("status") &&
                  obs.contains("body"),
              "API response");
    else if (category == "browser")
      require(obs.at("steps").size() == plan.at("journey").at("steps").size(),
              "journey steps");
    else if (category == "accessibility")
      require(obs.at("passed").is_number_integer() && obs.at("passed") > 0 &&
                  obs.at("violations").empty(),
              "accessibility scan");
    else if (category == "contract")
      require(obs.at("types").is_object() && obs.at("openapi").is_boolean(),
              "contract observation");
  }
  if (category == "visual") {
    auto &percent = item.at("changedPercent");
    require(percent.is_number() && percent >= 0 && percent <= 100,
            "pixel difference");
    require(item.at("status") ==
                (percent > plan.at("maxChangedPercent") ? "FAIL" : "PASS"),
            "visual finding");
  } else if (category != "performance") {
    auto outcome = !item.at("baseline").at("errors").empty()    ? "INCONCLUSIVE"
                   : !item.at("candidate").at("errors").empty() ? "FAIL"
                                                                : "PASS";
    require(item.at("status") == outcome, "assertion outcome");
  }
}

// Recompute nearest-rank p95 and the budget independently of the worker.
// Missing samples cannot authorize release. Contradictory reports are errors.
bool verifyMetrics(const Json &metrics, const Json &plan, const Json &check) {
  bool complete = true;
  for (auto side : {"baseline", "candidate"}) {
    auto &m = metrics.at(side);
    require(m.at("count").is_number_integer() &&
                m.at("errors").is_number_integer(),
            "integer sample counts");
    auto n = m.at("count").get<int>(), errors = m.at("errors").get<int>();
    require(n >= 0 && n <= 120 && errors >= 0 && errors <= n &&
                m.at("samples").is_array(),
            "sample counts");
    for (auto &value : m.at("samples"))
      require(value.is_number() && value >= 0, "latency sample");
    if (n != plan.at("count") || n < 20 ||
        m.at("samples").size() != static_cast<size_t>(n) ||
        !m.at("p95").is_number()) {
      complete = false;
      continue;
    }
    auto sorted = m.at("samples").get<std::vector<double>>();
    std::sort(sorted.begin(), sorted.end());
    require(m.at("p95") == sorted[(n * 95 + 99) / 100 - 1],
            "p95 does not match samples");
    for (auto field : {"count", "errors", "p95"})
      require(check.at(side).at(field) == m.at(field), "performance summary");
  }
  if (!complete)
    return false;
  auto &a = metrics.at("baseline");
  auto &b = metrics.at("candidate");
  auto unreliable = [&](const Json &m) {
    return 100.0 * m.at("errors").get<int>() / m.at("count").get<int>() >
           plan.value("maxErrorPercent", 0.0);
  };
  double delta = b.at("p95").get<double>() - a.at("p95").get<double>();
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
  for (auto &s : run.at("stages")) {
    auto name = s.at("name").get<std::string>();
    auto status = s.at("status");
    require(s.at("durationMs").is_number() && s.at("durationMs") >= 0,
            name + " duration");
    if (status == "SKIPPED")
      continue;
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
    verifyObservation(item, plan, index);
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
