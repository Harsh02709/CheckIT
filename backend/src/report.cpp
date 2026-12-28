#include "checkit.hpp"
#include <fstream>
#include <map>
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
void validate(const Json &req, bool imports, bool web_imports) {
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
    if (kind == "web" && !web_imports)
      throw Problem(403, "Website imports require authorized browser isolation");
    if (kind == "api" && !imports)
      throw Problem(403, "API imports require authorized Docker API mode");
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
// Keep each stage and its observations in the same durable update. The event
// logger receives references only, never response bodies or browser artifacts.
void worker_stage(Json &run, Json &item) {
  static const std::map<std::string, std::string> groups{
      {"Functional", "api"}, {"Contract", "contract"}, {"Browser", "browser"},
      {"Accessibility", "accessibility"}, {"Visual", "visual"},
      {"Performance", "performance"}};
  const auto name = item.at("name").get<std::string>();
  const auto status = item.at("status").get<std::string>();
  const auto &stages = run.at("stages");
  const bool running = !stages.empty() && stages.back().at("status") == "RUNNING";
  if ((status == "RUNNING") == running || item.contains("checkRefs") ||
      !item.at("message").is_string() || !item.at("durationMs").is_number() ||
      item.at("durationMs") < 0)
    throw std::runtime_error("Invalid worker stage transition");
  if (status == "RUNNING" || status == "SKIPPED" || status == "ERROR" ||
      !groups.contains(name)) {
    if (item.contains("evidence"))
      throw std::runtime_error("Unexpected stage evidence");
    stage(run, item);
    return;
  }
  auto &payload = item.at("evidence");
  auto &checks = payload.at("checks");
  const bool measured = name == "Performance";
  if (!checks.is_array() || checks.empty() || checks.size() > 10 ||
      payload.contains("metrics") != measured)
    throw std::runtime_error("Invalid stage observations");
  auto refs = Json::array();
  bool failed = false, incomplete = false;
  for (const auto &check : checks) {
    auto outcome = check.at("status").get<std::string>();
    if (check.at("category") != groups.at(name) ||
        !check.at("name").is_string() || !check.at("message").is_string() ||
        !check.at("blocking").is_boolean() || !check.contains("baseline") ||
        !check.contains("candidate") ||
        (outcome != "PASS" && outcome != "FAIL" && outcome != "INCONCLUSIVE"))
      throw std::runtime_error("Invalid observation for " + name);
    failed |= outcome == "FAIL";
    incomplete |= outcome == "INCONCLUSIVE";
    refs.push_back(run.at("checks").size() + refs.size());
  }
  if (status != (failed ? "FAIL" : incomplete ? "INCONCLUSIVE" : "PASS"))
    throw std::runtime_error("Stage outcome contradicts its observations");
  Json data = std::move(payload);
  item.erase("evidence");
  item["checkRefs"] = std::move(refs);
  stage(run, item);
  for (auto &check : data.at("checks"))
    run.at("checks").push_back(std::move(check));
  if (measured)
    run["metrics"] = std::move(data.at("metrics"));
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

} // namespace checkit
