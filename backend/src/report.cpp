#include "checkit.hpp"
#include <fstream>
#include <set>

namespace checkit {
Json parse(const std::string &input, size_t limit) {
  if (input.size() > limit)
    throw Problem(413, "Input exceeds size limit");
  try {
    return Json::parse(input, [](int depth, auto, Json &) {
      if (depth > 48)
        throw Problem(400, "JSON nesting exceeds limit");
      return true;
    });
  } catch (const Json::exception &) {
    throw Problem(400, "Invalid JSON");
  }
}
std::string read(const fs::path &path, size_t limit) {
  std::ifstream file(path, std::ios::binary);
  if (!file)
    throw Problem(400, "Cannot open input file");
  std::string data(limit + 1, '\0');
  file.read(data.data(), data.size());
  if (file.bad())
    throw Problem(400, "Input read failed");
  if (static_cast<size_t>(file.gcount()) > limit)
    throw Problem(413, "Input exceeds size limit");
  data.resize(file.gcount());
  return data;
}
Json defaults(const std::string &kind) {
  if (kind != "api" && kind != "web")
    throw Problem(400, "Unknown application type");
  return parse(
      read("examples/" + kind + "-baseline/checkit.json", max_manifest));
}
void validate(const Json &req, bool imports) {
  if (!req.is_object())
    throw Problem(400, "Expected an object");
  auto field = [&](const char *name, size_t limit) {
    if (!req.contains(name) || !req.at(name).is_string())
      throw Problem(400, std::string("Missing ") + name);
    auto s = req.at(name).get<std::string>();
    if (s.size() > limit || s.find_first_not_of(' ') == std::string::npos ||
        std::any_of(s.begin(), s.end(), [](unsigned char c) { return c < 32; }))
      throw Problem(400, std::string("Invalid ") + name);
    return s;
  };
  auto kind = field("kind", 3), scenario = field("scenario", 16);
  field("project", 100);
  if (kind != "api" && kind != "web")
    throw Problem(400, "Expected api or web");
  std::set<std::string> allowed{"kind", "scenario", "project", "manifest"};
  if (scenario == "github" || scenario == "zip") {
    if (!imports || kind != "api")
      throw Problem(403, "Imports require authorized Docker API mode");
    if (!req.contains("manifest"))
      throw Problem(400, "A test manifest is required");
    if (scenario == "github") {
      for (auto key : {"baselineRoot", "candidateRoot"}) {
        if (!req.contains(key))
          continue;
        auto root = field(key, 120);
        if (root.front() == '/' || root.find("..") != std::string::npos ||
            root.find('\\') != std::string::npos)
          throw Problem(400, "Expected a relative project directory");
        allowed.insert(key);
      }
      for (auto key : {"repository", "baselineRef", "candidateRef"}) {
        field(key, 200);
        allowed.insert(key);
      }
    }
  } else if (scenario != "control" && scenario != "regression")
    throw Problem(400, "Unknown source profile");
  for (auto &[key, value] : req.items())
    if (!allowed.contains(key))
      throw Problem(400, "Unexpected request parameter");
  if (req.contains("manifest") && !req["manifest"].is_object())
    throw Problem(400, "Manifest must be an object");
}

void stage(Json &run, const Json &item) {
  if (!item.at("name").is_string() || !item.at("status").is_string())
    throw std::runtime_error("Malformed stage");
  auto &stages = run.at("stages");
  if (!stages.empty() && stages.back().at("status") == "RUNNING") {
    if (stages.back().at("name") != item.at("name") ||
        item.at("status") == "RUNNING")
      throw std::runtime_error("Stage transition out of order");
    stages.back() = item;
  } else {
    if (stages.size() >= 32)
      throw std::runtime_error("Too many stages");
    for (auto &prior : stages)
      if (prior.at("name") == item.at("name"))
        throw std::runtime_error("Duplicate stage");
    stages.push_back(item);
  }
}
void interrupt(Json &run, std::string status, std::string message) {
  run["status"] = status;
  run["error"] = message;
  for (auto &stage : run.at("stages"))
    if (stage.at("status") == "RUNNING") {
      stage["status"] = status;
      stage["message"] = message;
    }
}

namespace {
void require(bool ok, const std::string &what) {
  if (!ok)
    throw std::runtime_error("Missing or invalid evidence: " + what);
}
bool data(const Json &item, const char *key, const char *prefix) {
  return item.contains(key) && item.at(key).is_string() &&
         item.at(key).get_ref<const std::string &>().starts_with(prefix);
}
} // namespace
std::string decision(const Json &run) {
  bool web = run.at("kind") == "web", failed = false, incomplete = false;
  auto &plan = run.at("manifest");
  std::set<std::string> required = {"Ingestion", "Configuration", "Preparation",
                                    "Readiness", "Performance",   "Evidence"};
  if (run.value("scenario", "") == "github" ||
      run.value("scenario", "") == "zip")
    required.insert({"Import configuration", "Source intake",
                     "Archive extraction", "Isolated startup"});
  size_t contracts = 0;
  if (web)
    required.insert({"Browser", "Accessibility", "Visual"});
  else {
    required.insert("Functional");
    for (auto &test : plan.at("tests")) {
      bool typed = test.contains("required") || test.contains("optional");
      if (plan.contains("openapi")) {
        auto &paths = plan.at("openapi").at("paths");
        auto path = test.at("path").get<std::string>();
        typed |=
            paths.contains(path) && paths.at(path)
                                        .at("get")
                                        .at("responses")
                                        .contains(test.at("status").dump());
      }
      if (typed)
        ++contracts;
    }
    if (contracts)
      required.insert("Contract");
  }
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
  std::map<std::string, size_t> counts;
  for (auto &item : run.at("checks")) {
    auto status = item.at("status");
    auto category = item.at("category").get<std::string>();
    bool blocking = item.at("blocking").get<bool>();
    require(item.at("name").is_string() && item.at("message").is_string(),
            "check details");
    if (status == "SKIPPED") {
      if (blocking)
        incomplete = true;
      continue;
    }
    require(status == "PASS" || status == "FAIL" || status == "INCONCLUSIVE",
            "check status");
    require(blocking == (category != "visual"), "required check policy");
    for (auto side : {"baseline", "candidate"})
      require(item.contains(side) && !item.at(side).is_null(),
              "paired observations");
    if (blocking && status == "FAIL")
      failed = true;
    if (blocking && status == "INCONCLUSIVE")
      incomplete = true;
    if (category == "visual" || category == "browser") {
      for (auto side : {"baseline", "candidate"}) {
        if (category == "visual")
          require(data(item, side, "data:image/png;base64,iVBOR"),
                  "PNG screenshot");
        else
          require(
              data(item.at("traces"), side, "data:application/zip;base64,UEs"),
              "browser trace");
      }
    }
    counts[category]++;
  }
  if (web) {
    for (auto key : {"visual", "browser", "accessibility"})
      require(counts[key] >= plan.at("viewports").size(), key);
  } else {
    require(counts["api"] >= plan.at("tests").size(), "API assertions");
    require(counts["contract"] == contracts, "contract assertions");
  }
  require(counts["performance"] > 0, "performance budget");
  for (auto side : {"baseline", "candidate"}) {
    auto &m = run.at("metrics").at(side);
    auto n = m.at("count").get<int>();
    auto errors = m.at("errors").get<int>();
    require(n >= 0 && errors >= 0 && errors <= n && m.at("samples").is_array(),
            "sample counts");
    for (auto &sample : m.at("samples"))
      require(sample.is_number() && sample >= 0, "latency sample");
    if (n != plan.at("performance").at("count") || n < 20 ||
        m.at("samples").size() != static_cast<size_t>(n) ||
        !m.at("p95").is_number())
      incomplete = true;
  }
  if (failed)
    return "FAIL";
  return incomplete ? "INCONCLUSIVE" : "PASS";
}
} // namespace checkit
