#include "checkit.hpp"
#include <iostream>
#ifdef _WIN32
#include <process.h>
#else
#include <unistd.h>
#endif

using namespace checkit;

void expect(bool good, const std::string &message) {
  if (!good)
    throw std::runtime_error(message);
}
template <typename Function> void rejects(Function check) {
  try {
    check();
  } catch (const std::exception &) {
    return;
  }
  throw std::runtime_error("Expected an exception");
}
void inputs() {
  Json req = {{"kind", "api"}, {"scenario", "control"}, {"project", "Test"}};
  validate(req, false);
  for (auto key : {"urls", "command", "baselinePath", "id", "status"}) {
    auto copy = req;
    copy[key] = "unexpected";
    rejects([&] { validate(copy, true); });
  }
  rejects([] { parse(std::string(100, '[') + std::string(100, ']')); });
  rejects([] { parse("{"); });
  rejects([] { parse(std::string("{}\0[]", 5)); });
  rejects([] { parse(std::string(max_manifest + 1, ' ')); });
  rejects([] { parse(R"({"tests":[],"te\u0073ts":[{}]})"); });
  rejects([] { parse(R"({"fields":{"id":4,"id":4}})"); });
  for (auto token : {"9007199254740992", "-9007199254740992", "1e-999",
                     "1.00000000000000001", "41.999999999999999999",
                     "-42.0000000000000001", "1e400", "1.23e+25"})
    rejects([&] { parse(token); });
  expect(parse("-0.00e100001") == 0 && parse("0e-100001") == 0,
         "A zero mantissa stays zero at every exponent");
  auto accepted = parse(R"([{"id":4.20e1},{"id":-42.0},0.1000,1e-7,5e-324])");
  expect(accepted == Json::parse(R"([{"id":42},{"id":-42},0.1,0.0000001,5e-324])"),
         "JSON number notation or scoped keys");
  req["scenario"] = "github";
  rejects([&] { validate(req, false); });
  rejects([&] { validate(req, true); });
  req.update({{"manifest", Json::object()},
              {"repository", "team/project"},
              {"baselineRef", "main"},
              {"candidateRef", "release"},
              {"candidateRoot", "services/api"}});
  validate(req, true);
  rejects([&] { validate(req, false, true); });
  auto website = req;
  website["kind"] = "web";
  rejects([&] { validate(website, true, false); });
  validate(website, false, true);
  Json zip = {{"kind", "web"}, {"scenario", "zip"}, {"project", "Rail"},
              {"manifest", Json::object()}};
  rejects([&] { validate(zip, true, false); });
  validate(zip, false, true);
  zip["urls"] = Json::array();
  rejects([&] { validate(zip, false, true); });
  for (auto invalid : {"/app", "../root", "sub/../../outer", "a\\b", ""}) {
    req["candidateRoot"] = invalid;
    rejects([&] { validate(req, true); });
  }
}
void apiAssertions(Json job) {
  auto &plan = job.at("manifest");
  auto &test = plan.at("tests")[0];
  test = Json::parse(R"({
    "path":"/orders","status":200,"fields":{"items.0.quantity":2},
    "required":{"items.0.quantity":"number","note":"null"},
    "optional":{"discount":"integer"}
  })");
  plan["openapi"]["paths"]["/orders"]["get"]["responses"]["200"]["content"]
      ["application/json"]["schema"] = Json::parse(R"({
    "type":"object","required":["items"],
    "properties":{"items":{"type":"array","items":{
      "type":"object","required":["sku"],"additionalProperties":false,
      "properties":{"sku":{"type":"string"},"quantity":{"type":"integer"}}
    }}}
  })");
  stage(job, {{"name", "Contract"}, {"status", "PASS"}, {"durationMs", 1}});
  auto &checks = job.at("checks");
  checks.push_back(Json::parse(R"({
    "index":0,"name":"Order schema","category":"contract","status":"PASS",
    "message":"ok","blocking":true
  })"));
  for (auto side : {"baseline", "candidate"}) {
    checks[0][side]["body"] = Json::parse(
        R"({"items":[{"sku":"X","quantity":2}],"note":null})");
    checks[2][side] = Json::parse(R"({
      "types":{"items.0.quantity":"integer","note":"null"},
      "openapi":true,"errors":[]
    })");
  }
  expect(decision(job) == "PASS", "Nested API assertions");
  // Keep the worker's PASS and empty error arrays while changing the evidence.
  auto mutate = [&](const char *path, Json value) {
    auto changed = job;
    changed[Json::json_pointer(path)] = std::move(value);
    rejects([&] { decision(changed); });
  };
  mutate("/checks/0/baseline/jsonContentType", false);
  mutate("/checks/0/candidate/body/items/0/quantity", 3);
  mutate("/checks/0/candidate/body/items/0/sku", 42);
  mutate("/checks/0/candidate/body/items/0/extra", true);
  mutate("/checks/0/candidate/body/discount", "3");
  mutate("/checks/0/baseline/body/note", false);
  mutate("/checks/2/candidate/types", Json::object());
  mutate("/checks/2/candidate/openapi", false);
  mutate("/manifest/tests/0/body", Json::object());
  mutate("/manifest/tests/0/fields/items.length", 1);
  mutate("/manifest/tests/0/fields/items.00.quantity", 2);
  mutate("/manifest/tests/0/fields/items.999999999999999999999", nullptr);
  test["body"] = checks[0].at("candidate").at("body");
  expect(decision(job) == "PASS", "Matching exact body and contract");
}

void scorecard() {
  Json job = Json::parse(R"({
    "kind":"api","manifest":{"tests":[{"status":200}],"performance":{"count":20,"maxP95IncreaseMs":80}},
    "stages":[], "checks":[
      {"index":0,"name":"Test","category":"api","status":"PASS","message":"ok","blocking":true,"baseline":{},"candidate":{}},
      {"index":0,"name":"Load","category":"performance","status":"PASS","message":"ok","blocking":true,"baseline":{},"candidate":{}}]
  })");
  for (auto s : {"Ingestion", "Configuration", "Preparation", "Readiness",
                 "Functional", "Performance", "Evidence"})
    stage(job, {{"name", s}, {"status", "PASS"}, {"durationMs", 1}});
  for (auto side : {"baseline", "candidate"})
    job["metrics"][side] = {{"count", 20},
                            {"errors", 0},
                            {"errorPercent", 0},
                            {"samples", std::vector<int>(20, 1)},
                            {"p50", 1}, {"p95", 1}, {"p99", nullptr}};
  for (auto side : {"baseline", "candidate"}) {
    job["checks"][0][side] = {
        {"status", 200}, {"body", Json::object()}, {"errors", Json::array()},
        {"jsonContentType", true}};
    job["checks"][1][side] = {{"count", 20}, {"errors", 0}, {"p95", 1}};
  }
  expect(decision(job) == "PASS", "Complete evidence");
  apiAssertions(job);
  auto broken = job;
  for (auto field : {"count", "errors", "p50", "p99", "errorPercent"}) {
    broken = job;
    auto &value = broken["metrics"]["candidate"][field];
    value = 2;
    if (std::string(field) == "count" || std::string(field) == "errors") {
      value = (1ULL << 32) + job["metrics"]["candidate"][field].get<int>();
      broken["checks"][1]["candidate"][field] = value;
    }
    rejects([&] { decision(broken); });
  }
  broken = job;
  broken["metrics"]["candidate"]["samples"][0] = 1.0001;
  rejects([&] { decision(broken); });
  broken = job;
  broken["manifest"]["performance"]["count"] = 100;
  for (auto side : {"baseline", "candidate"}) {
    auto &m = broken["metrics"][side];
    m.update({{"count", 100}, {"p50", 50}, {"p95", 95}, {"p99", 99}});
    m["samples"] = Json::array();
    for (int i = 100; i; --i)
      m["samples"].push_back(i);
    broken["checks"][1][side].update({{"count", 100}, {"p95", 95}});
  }
  expect(decision(broken) == "PASS", "All percentiles on 100 samples");
  broken["metrics"]["candidate"]["p99"] = 100;
  rejects([&] { decision(broken); });
  broken = job;
  broken["manifest"]["performance"]["maxP95IncreaseMs"] = 0.1;
  for (auto side : {"baseline", "candidate"}) {
    double ms = std::string(side) == "baseline" ? 20.0 : 20.1;
    broken["metrics"][side]["samples"] = std::vector<double>(20, ms);
    broken["metrics"][side]["p50"] = ms;
    broken["metrics"][side]["p95"] = ms;
    broken["checks"][1][side]["p95"] = ms;
  }
  expect(decision(broken) == "PASS", "Exact p95 budget tie");
  broken["manifest"]["performance"]["maxP95IncreaseMs"] = 0.099;
  rejects([&] { decision(broken); });
  broken["checks"][1]["status"] = "FAIL";
  expect(decision(broken) == "FAIL", "One microsecond over budget");
  broken = job;
  broken["manifest"]["tests"].push_back(Json{{"status", 200}});
  broken["checks"].push_back(job.at("checks")[0]);
  rejects([&] { decision(broken); });
  broken = job;
  broken["metrics"]["candidate"]["samples"] = std::vector<int>(20, 500);
  rejects([&] { decision(broken); });
  broken = job;
  broken["metrics"]["candidate"]["errors"] = 20;
  broken["checks"][1]["candidate"]["errors"] = 20;
  rejects([&] { decision(broken); });
  broken = job;
  broken["checks"][0]["candidate"].erase("body");
  rejects([&] { decision(broken); });
  broken = job;
  broken["scenario"] = "zip";
  rejects([&] { decision(broken); });
  broken = job;
  broken["manifest"]["tests"][0]["optional"] = {{"id", "integer"}};
  rejects([&] { decision(broken); });
  broken = job;
  broken["checks"][0].erase("candidate");
  rejects([&] { decision(broken); });
  broken = job;
  broken["stages"].erase(1);
  rejects([&] { decision(broken); });
  broken = job;
  broken["checks"].erase(0);
  rejects([&] { decision(broken); });
  broken = job;
  broken["stages"][0]["status"] = "SKIPPED";
  rejects([&] { decision(broken); });
  broken = job;
  broken["metrics"]["candidate"]["p95"] = nullptr;
  expect(decision(broken) == "INCONCLUSIVE", "Missing percentile");
  broken = job;
  broken["metrics"]["baseline"]["samples"] = Json::array();
  expect(decision(broken) == "INCONCLUSIVE", "Incomplete metrics");
  broken = job;
  broken["checks"][0]["candidate"]["errors"].push_back("wrong type");
  broken["checks"][0]["status"] = "FAIL";
  expect(decision(broken) == "FAIL", "Functional regression");
  broken = job;
  broken["checks"].push_back({{"category", "visual"},
                              {"name", "viewport"},
                              {"status", "PASS"},
                              {"blocking", false},
                              {"message", "ok"}});
  rejects([&] { decision(broken); });
  rejects([&] { stage(job, job.at("stages")[0]); });
}
void browser_evidence() {
  // Exercise both verdicts with the captured Chromium PNGs and Playwright ZIPs.
  auto root = fs::path(__FILE__).parent_path().parent_path().parent_path();
  auto archive = Json::parse(read(root / "reports/runs.json", 32u << 20));
  Json control, regression;
  for (auto &run : archive) {
    if (run.at("kind") != "web")
      continue;
    // Early recordings predate explicit per-category indices.
    Json next = Json::object();
    for (auto &check : run.at("checks")) {
      auto category = check.at("category").get<std::string>();
      size_t index = next.value(category, size_t{0});
      if (!check.contains("index"))
        check["index"] = index;
      next[category] = index + 1;
    }
    (run.at("scenario") == "control" ? control : regression) = run;
  }
  expect(decision(control) == "PASS", "Recorded browser control");
  expect(decision(regression) == "FAIL", "Recorded browser regression");

  auto check = [](Json &run, const char *category) -> Json & {
    for (auto &item : run.at("checks"))
      if (item.at("category") == category && item.at("index") == 0)
        return item;
    throw std::runtime_error("Missing recorded check");
  };
  auto change = [&](Json &field, Json value) {
    auto old = std::move(field);
    field = std::move(value);
    rejects([&] { decision(control); });
    field = std::move(old);
  };

  auto &browser = check(control, "browser");
  auto &steps = browser.at("candidate").at("steps");
  change(steps.at(0).at("selector"), "#another");
  change(steps.at(0).at("actual"), "Wrong heading");
  change(steps.at(0).at("expected"), "Wrong heading");
  change(steps.at(1).at("clicked"), false);
  change(steps, Json::array());
  auto &trace = browser.at("traces").at("baseline");
  auto zip = trace.get<std::string>();
  change(trace, "data:application/zip;base64,UEsDBA==");
  change(trace, zip.substr(0, zip.size() - 4));
  change(trace, zip.replace(50, 1, "!"));

  auto &scan = check(control, "accessibility").at("candidate");
  change(scan.at("passed"), 0);
  change(scan.at("incomplete"), nullptr);
  auto &violations =
      check(regression, "accessibility").at("candidate").at("violations");
  change(scan.at("violations"), violations);
  violations.at(0).at("id") = "unrelated";
  rejects([&] { decision(regression); });

  auto &visual = check(control, "visual");
  auto &image = visual.at("candidate");
  auto png = image.get<std::string>();
  change(image, "data:image/png;base64,iVBORw0KGgo=");
  change(image, png.substr(0, png.size() - 4));
  change(image, png + std::string(540000, 'A'));
  change(image, png.replace(70, 1, "="));
  change(control.at("manifest").at("viewports").at(0).at("width"), 800);
  change(visual.at("changedPixels"), -1);
  change(visual.at("changedPixels"), 1);
  change(visual.at("changedPercent"), 0.1);
  auto &viewport = control.at("manifest").at("viewports").at(0);
  auto pixels = viewport.at("width").get<int>() * viewport.at("height").get<int>();
  change(visual.at("changedPixels"), pixels + 1);

  auto typed = control;
  typed["manifest"]["build"] = "typescript";
  rejects([&] { decision(typed); });
  typed["scenario"] = "zip";
  for (auto name : {"Import configuration", "Source intake", "Archive extraction",
                    "Isolated startup"}) {
    stage(typed, {{"name", name}, {"status", "PASS"}, {"durationMs", 1}});
    if (std::string(name) == "Source intake")
      typed["stages"].back()["archiveDigests"] = {
          {"baseline", std::string(64, '1')}, {"candidate", std::string(64, '2')}};
  }
  rejects([&] { decision(typed); });
  stage(typed, {{"name", "Build"}, {"status", "PASS"}, {"durationMs", 1}});
  rejects([&] { decision(typed); });
  auto &digests = typed["stages"].back()["outputDigests"];
  digests = {{"baseline", std::string(64, 'a')}, {"candidate", std::string(64, 'b')}};
  for (auto &item : typed["checks"])
    if (item["category"] == "browser")
      for (auto side : {"baseline", "candidate"}) {
        item[side]["compiledScriptLoaded"] = true;
        item[side]["executedSha256"] = digests[side];
      }
  expect(decision(typed) == "PASS", "Compiled scripts at both viewports");
  auto github = typed;
  github["scenario"] = "github";
  github["baselineRef"] = "stable";
  github["candidateRef"] = std::string(40, 'B');
  rejects([&] { decision(github); });
  for (auto &s : github["stages"])
    if (s["name"] == "Archive extraction")
      s["commits"] = {{"baseline", std::string(40, 'a')},
                      {"candidate", std::string(40, 'b')}};
  expect(decision(github) == "PASS", "Resolved branch and pinned commit");
  github["candidateRef"] = std::string(40, 'c');
  rejects([&] { decision(github); });
  github["candidateRef"] = "main";
  for (auto &s : github["stages"])
    if (s["name"] == "Source intake")
      s["archiveDigests"].erase("baseline");
  rejects([&] { decision(github); });
  auto &observed = check(typed, "browser")["candidate"]["executedSha256"];
  observed = digests["baseline"];
  rejects([&] { decision(typed); });
  observed = digests["candidate"];
  auto malformed = typed;
  malformed["stages"].back()["outputDigests"]["baseline"] = std::string(64, 'z');
  rejects([&] { decision(malformed); });
  check(typed, "browser")["candidate"].erase("executedSha256");
  rejects([&] { decision(typed); });
  check(typed, "browser")["candidate"]["executedSha256"] = digests["candidate"];
  check(typed, "browser")["candidate"]["compiledScriptLoaded"] = false;
  rejects([&] { decision(typed); });

  // A measured visual change alone remains advisory.
  visual = check(regression, "visual");
  expect(decision(control) == "PASS", "Visual-only findings are advisory");
}
void workers() {
  auto ignore = [](auto &) {};
  const Command slow{{"node", "-e", "setTimeout(() => {}, 10000)"}, 100ms};
  rejects([&] { supervise(slow, false, ignore); });
  rejects([&] { supervise({{"node", "-e", "process.exit(9)"}}, false, ignore); });
  rejects([&] { supervise({{"nonexistent-checkit-tool"}}, false, ignore); });
  rejects([&] { supervise(slow, true, ignore); });
  rejects([&] { supervise({{"node", "-e", "process.stdout.write('partial')"}}, false, ignore); });
#ifdef _WIN32
  _putenv_s("CHECKIT_PRIVATE", "hidden");
#else
  setenv("CHECKIT_PRIVATE", "hidden", 1);
  rejects([&] {
    supervise({{"python3", "-c",
                "import signal; signal.raise_signal(signal.SIGKILL)"}},
              false, ignore);
  });
#endif
  std::string message;
  supervise({{"node", "-e", "if (process.env.CHECKIT_PRIVATE) process.exit(3); console.log(process.argv[1])",
              "quoted \"value\" and spaces\\"}}, false,
            [&](const auto &line) { message = line; });
  expect(message == "quoted \"value\" and spaces\\", "Worker argument or environment changed");
}
void storage() {
#ifdef _WIN32
  const int pid = _getpid();
#else
  const int pid = getpid();
#endif
  auto dir = fs::temp_directory_path() / ("checkit-test-" + std::to_string(pid));
  if (!fs::create_directory(dir))
    throw std::runtime_error("Test directory exists");
  {
    Store db(dir);
    rejects([&] { Store other(dir); });
    Json item = {{"checks", Json::array()},
                 {"status", "PASS"},
                 {"stages", Json::array()}};
    for (int i = 0; i < 25; i++)
      db.add(item);
    item["status"] = "RUNNING";
    stage(item, {{"status", "RUNNING"}, {"name", "Preparation"}});
    db.add(item);
    item["stages"] = Json::array();
    item["kind"] = "web";
    item["scenario"] = "zip";
    item["manifest"] = {{"build", "typescript"}};
    stage(item, {{"status", "PASS"}, {"name", "Configuration"}});
    stage(item, {{"status", "RUNNING"}, {"name", "Build"}});
    db.add(item);
    expect(db.list().size() == 20, "Retention bound");
    rejects([&] { db.get(1); });
  }
  {
    Store db(dir);
    auto job = db.get(26);
    expect(job["status"] == "ERROR" && job["stages"][0]["status"] == "ERROR",
           "Interrupted preparation");
    auto building = db.get(27);
    expect(building["status"] == "ERROR" &&
               building["stages"][0]["status"] == "PASS" &&
               building["stages"][1]["status"] == "ERROR" &&
               !building["stages"][1].contains("outputDigests"),
           "Interrupted build must not imply compiled outputs");
    expect(db.get(25)["status"] == "PASS", "Terminal result must survive");
  }
  fs::remove_all(dir);
}
int main() {
  try {
    inputs();
    scorecard();
    browser_evidence();
    workers();
    storage();
  } catch (const std::exception &e) {
    std::cerr << e.what() << '\n';
    return 1;
  }
}
