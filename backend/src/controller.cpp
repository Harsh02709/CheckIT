#include "checkit.hpp"
#include "paths.hpp"
#include <ctime>
#include <fstream>

namespace checkit {
namespace {
std::string timestamp() {
  auto now = time(nullptr);
  std::tm tm{};
#ifdef _WIN32
  if (gmtime_s(&tm, &now) != 0)
#else
  if (!gmtime_r(&now, &tm))
#endif
    throw std::runtime_error("Cannot read UTC clock");
  char buf[32];
  strftime(buf, sizeof buf, "%FT%TZ", &tm);
  return buf;
}
auto elapsed(Clock::time_point start) {
  return std::chrono::duration_cast<std::chrono::milliseconds>(Clock::now() -
                                                               start)
      .count();
}
void write_file(const fs::path &dest, const std::string &data) {
  std::ofstream stream;
  stream.exceptions(std::ios::failbit | std::ios::badbit);
  stream.open(dest, std::ios::binary);
  stream.write(data.data(), data.size());
  stream.close();
}
void adapter(const std::string &operation, const std::string &path = "") {
  Command command{{"python3", "adapters/run.py", operation}, 18s, true};
  if (!path.empty())
    command.args.push_back(path);
  supervise(command, false, [](auto &) {});
}
void cleanup(const fs::path &job) {
  if (fs::exists(job / "import"))
    adapter("--cleanup", utf8(job / "request.json"));
  fs::remove_all(job);
}
} // namespace
Controller::Controller(fs::path dir, bool enable_imports, bool enable_web_imports)
    : state(fs::absolute(dir)), db(state) {
  auto jobs = state / "jobs";
#ifdef _WIN32
  reason = web_reason = "ZIP and GitHub imports require the Linux controller and Docker. See the Windows guide for WSL 2 setup.";
  if (enable_imports || enable_web_imports)
    throw std::runtime_error(reason);
#endif
  reject_link(jobs);
  fs::create_directories(jobs);
  for (auto &job : fs::directory_iterator(jobs)) {
    reject_link(job.path());
    const auto name = utf8(job.path().filename());
    if (!job.is_directory() ||
        name.find_first_not_of("0123456789") != std::string::npos)
      throw std::runtime_error("Unexpected entry in private jobs directory");
    // Only reclaim an interrupted job known to this store.
    auto id = std::stoll(name);
    if (name != std::to_string(id) || !db.get(id).contains("id"))
      throw std::runtime_error("Unknown job directory");
    try {
      cleanup(job.path());
    } catch (const std::exception &e) {
      // Preserve the source directory and its owning row for the next restart.
      log({{"event", "recovery_failed"}, {"id", id}, {"message", e.what()}});
      failure = "Pending cleanup failed. Check local storage and Docker, then "
                "restart.";
      return;
    }
  }
  auto probe = [](const char *option, bool &available, std::string &why) {
    try {
      adapter(option);
      available = true;
      why.clear();
    } catch (const std::exception &e) {
      why = e.what();
      log({{"event", "imports_disabled"}, {"probe", option}, {"reason", why}});
    }
  };
  if (enable_imports)
    probe("--probe", imports, reason);
  if (enable_web_imports)
    probe("--probe-web", web_imports, web_reason);
  worker = std::thread([this] { work(); });
}
Controller::~Controller() {
  {
    std::lock_guard lock(mutex);
    stopping = true;
    cancel_requested = true;
  }
  ready.notify_all();
  if (worker.joinable())
    worker.join();
}
// Called with mutex held. Reads of existing reports remain available.
void Controller::require_worker() const {
  if (!failure.empty())
    throw Problem(503, failure);
}
Json Controller::health() const {
  std::lock_guard lock(mutex);
  require_worker();
#ifdef _WIN32
  constexpr auto platform = "windows";
#else
  constexpr auto platform = "linux";
#endif
  return {{"ok", true}, {"platform", platform}, {"imports", imports},
          {"importsReason", reason}, {"webImports", web_imports},
          {"webImportsReason", web_reason},
          {"workers", 1}, {"queueLimit", 4}, {"retention", 20}};
}
Json Controller::get(Id n) {
  std::lock_guard lock(mutex);
  return db.get(n);
}
Json Controller::list() {
  std::lock_guard lock(mutex);
  return db.list();
}
Json Controller::wait(Id n) {
  std::unique_lock lock(mutex);
  ready.wait(lock, [&] {
    return active != n &&
           (!failure.empty() ||
            std::find(queue.begin(), queue.end(), n) == queue.end());
  });
  require_worker();
  return db.get(n);
}
Json Controller::submit(Json req, const Upload &files) {
  std::lock_guard lock(mutex);
  require_worker();
  validate(req, imports, web_imports);
  if (!req.contains("manifest"))
    req["manifest"] = defaults(req.at("kind"));
  if (req.at("scenario") == "zip") {
    if (files.baseline.empty() || files.candidate.empty())
      throw Problem(400, "Both ZIP archives are required");
    if (files.baseline.size() > max_upload ||
        files.candidate.size() > max_upload)
      throw Problem(413, "Each archive must be at most 5 MiB");
  }
  if (queue.size() >= 4)
    throw Problem(429, "Queue full. Retry later.");
  if (fs::space(state).available < 128u * 1024 * 1024)
    throw Problem(507, "Insufficient free space");
  Json job = req;
  job.update({{"createdAt", timestamp()},
              {"status", "QUEUED"},
              {"durationMs", 0},
              {"error", ""},
              {"checks", Json::array()},
              {"stages", Json::array()}});
  Id n = db.add(job);
  auto dir = state / "jobs" / std::to_string(n);
  bool created = false;
  try {
    created = fs::create_directory(dir);
    if (!created)
      throw std::runtime_error("Duplicate job directory");
    req["id"] = n;
    if (req.at("scenario") == "zip") {
      write_file(dir / "baseline.zip", files.baseline);
      write_file(dir / "candidate.zip", files.candidate);
      req["baselinePath"] = utf8(dir / "baseline.zip");
      req["candidatePath"] = utf8(dir / "candidate.zip");
    }
    write_file(dir / "request.json", req.dump());
    queue.push_back(n);
  } catch (...) {
    interrupt(job, "ERROR", "Could not store job input");
    try {
      db.save(job);
      if (created)
        fs::remove_all(dir);
    } catch (const std::exception &e) {
      // Preserve the owning record and stop admission before retention can
      // evict an input directory that requires recovery.
      failure = "Could not finalize rejected input. Check local storage and restart.";
      log({{"event", "submission_failed"}, {"id", n}, {"message", e.what()}});
      ready.notify_all();
      throw Problem(503, failure);
    }
    throw;
  }
  ready.notify_all();
  return job;
}
Json Controller::cancel(Id n) {
  std::lock_guard lock(mutex);
  require_worker();
  Json job = db.get(n);
  if (n == active)
    cancel_requested = true;
  else if (auto pending = std::find(queue.begin(), queue.end(), n);
           pending != queue.end()) {
    interrupt(job, "CANCELLED", "Cancelled before execution");
    try {
      // Keep the input and queue entry until cancellation is durable. A
      // failed write must never let the worker start this job on unlock.
      db.save(job);
      queue.erase(pending);
      fs::remove_all(state / "jobs" / std::to_string(n));
    } catch (const std::exception &e) {
      failure = "Queued cancellation failed. Check local storage and restart.";
      log({{"event", "cancellation_failed"}, {"id", n}, {"message", e.what()}});
      ready.notify_all();
      throw Problem(503, failure);
    }
    ready.notify_all();
  }
  return job;
}
void Controller::persist(const Json &job) {
  std::lock_guard lock(mutex);
  try {
    db.save(job);
  } catch (...) {
    failure =
        "Could not record stage progress. Check local storage and restart.";
    throw;
  }
}
void Controller::run(Json &job) {
  auto start = Clock::now();
  const Id n = job.at("id");
  auto dir = state / "jobs" / std::to_string(n);
  bool external = job.at("scenario") == "github" || job.at("scenario") == "zip";
  auto path = utf8(dir / "request.json");
  Command command{{"node", "runners/run.mjs", path}};
  if (external) {
    write_file(dir / "import", "1");
    command = {{"python3", "adapters/run.py", path}, 180s, true};
  }
  job["status"] = "RUNNING";
  persist(job);
  Json result;
  auto stage_start = start;
  auto update = [&](const std::string &line) {
    Json event = parse(line, 8u * 1024 * 1024);
    if (!result.is_null() || event.size() != 1)
      throw std::runtime_error("Unexpected worker message");
    if (event.contains("stage")) {
      auto &item = event.at("stage");
      worker_stage(job, item);
      if (item.at("status") == "RUNNING")
        stage_start = Clock::now();
      job["durationMs"] = elapsed(start);
      log({{"id", n}, {"stage", event.at("stage")}});
      persist(job);
    } else if (event.contains("result") && event.at("result").is_object())
      result = std::move(event.at("result"));
    else
      throw std::runtime_error("Unknown worker message");
  };
  try {
    supervise(command, cancel_requested, update);
    auto report_start = Clock::now();
    if (!job.contains("metrics") || !result.contains("checkCount") ||
        !result.at("checkCount").is_number_unsigned() ||
        result.at("checkCount") != job.at("checks").size())
      throw std::runtime_error("Worker did not provide a complete report");
    job["status"] = decision(job);
    stage(job,
          {{"name", "Report"},
           {"status", "PASS"},
           {"durationMs", elapsed(report_start)},
           {"message", "Evaluated " + std::to_string(job.at("checks").size()) +
                           " checks"}});
  } catch (const std::exception &e) {
    auto &stages = job.at("stages");
    if (!stages.empty() && stages.back().at("status") == "RUNNING")
      stages.back()["durationMs"] = elapsed(stage_start);
    // Cancellation is finalized after cleanup. Keep the interrupted stage
    // open so it receives the same terminal state as the job.
    if (!cancel_requested)
      interrupt(job, "ERROR", dynamic_cast<const Json::exception *>(&e)
                                  ? "Invalid worker evidence"
                                  : e.what());
  }
  job["durationMs"] = elapsed(start);
}
void Controller::work() try {
  while (true) {
    std::unique_lock lock(mutex);
    ready.wait(lock, [&] {
      return stopping || !failure.empty() || !queue.empty();
    });
    if (stopping || !failure.empty())
      return;
    active = queue.front();
    queue.pop_front();
    cancel_requested = false;
    auto job = db.get(active);
    lock.unlock();
    try {
      run(job);
    } catch (const std::exception &e) {
      interrupt(job, "ERROR", e.what());
    }
    bool cleaned = true;
    try {
      cleanup(state / "jobs" / std::to_string(active));
    } catch (const std::exception &e) {
      cleaned = false;
      interrupt(job, "ERROR", std::string("Cleanup failed: ") + e.what());
    }
    lock.lock();
    if (!cleaned)
      failure =
          "Job cleanup failed. Check local storage and Docker, then restart.";
    if (cancel_requested && cleaned && job.at("status") != "ERROR")
      interrupt(job, "CANCELLED", "Cancelled by operator");
    try {
      db.save(job);
    } catch (const std::exception &e) {
      failure = "Could not save final report. Check local storage and restart.";
      log({{"event", "persistence_error"}, {"message", e.what()}});
      job = db.get(active);
      interrupt(job, "ERROR", "Could not save final report");
      db.save(job);
    }
    log({{"id", active},
         {"status", job.at("status")},
         {"durationMs", job.at("durationMs")}});
    active = 0;
    ready.notify_all();
  }
} catch (const std::exception &e) {
  // A failed read or failed fallback write must not escape the worker thread.
  std::lock_guard lock(mutex);
  failure = "Worker stopped. Check local storage and restart the controller.";
  log({{"event", "worker_stopped"}, {"id", active}, {"message", e.what()}});
  active = 0;
  ready.notify_all();
}
} // namespace checkit
