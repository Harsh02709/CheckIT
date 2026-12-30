#pragma once
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <filesystem>
#include <functional>
#include <json.hpp>
#include <mutex>
#include <thread>
#include <vector>

struct sqlite3;
namespace checkit {
using Json = nlohmann::json;
namespace fs = std::filesystem;
using Clock = std::chrono::steady_clock;
using Id = std::int64_t;
using namespace std::chrono_literals;

constexpr auto max_upload = 5u * 1024 * 1024;
constexpr auto max_manifest = 64u * 1024;
struct Problem : std::runtime_error {
  int status;
  Problem(int code, const std::string &why)
      : std::runtime_error(why), status(code) {}
};
Json parse(const std::string &input, size_t limit = max_manifest);
std::string read(const fs::path &, size_t limit);
Json defaults(const std::string &kind);
void validate(const Json &request, bool imports, bool web_imports = false);
std::string decision(const Json &run);
void stage(Json &run, const Json &item);
void worker_stage(Json &run, Json &item);
void interrupt(Json &run, std::string status, std::string message);
void log(const Json &event);

// One Store per state directory. All access is serialized by the controller.
class Store {
  sqlite3 *db = nullptr;
#ifdef _WIN32
  void *lock_handle = nullptr;
#else
  int lock_fd = -1;
#endif
  void unlock();
  void exec(const char *);

public:
  explicit Store(const fs::path &);
  Store(const Store &) = delete;
  ~Store();
  Json get(Id);
  Json list();
  Id add(Json &);
  void save(const Json &);
};

struct Command {
  std::vector<std::string> args;
  std::chrono::milliseconds timeout = 120s;
  bool adapter = false;
};
void supervise(const Command &, const std::atomic_bool &cancel,
               const std::function<void(const std::string &)> &line);
struct Upload {
  std::string baseline, candidate;
};

class Controller {
  fs::path state;
  Store db;
  std::deque<Id> queue;
  Id active = 0;
  std::atomic_bool cancel_requested{false};
  mutable std::mutex mutex;
  std::condition_variable ready;
  bool stopping = false;
  std::string failure;
  bool imports = false;
  std::string reason =
      "Start with --trusted-imports after reviewing both sources.";
  bool web_imports = false;
  std::string web_reason =
      "Start with --trusted-web-imports after reviewing both sites.";
  std::thread worker;
  void require_worker() const;
  void work();
  void run(Json &);
  void persist(const Json &);

public:
  Controller(fs::path, bool enable_imports, bool enable_web_imports = false);
  ~Controller();
  Json health() const;
  Json submit(Json, const Upload & = {});
  Json cancel(Id);
  Json get(Id);
  Json list();
  Json wait(Id);
};
void serve(Controller &, int port, bool open_browser = false);
} // namespace checkit
