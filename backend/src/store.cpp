#include "checkit.hpp"
#include "paths.hpp"
#include <iostream>
#include <sqlite3.h>
#include <syncstream>
#ifndef _WIN32
#include <fcntl.h>
#include <sys/file.h>
#include <unistd.h>
#endif

namespace checkit {
void log(const Json &event) {
  std::osyncstream(std::cerr)
      << event.dump(-1, ' ', false, Json::error_handler_t::replace) << '\n';
}
namespace {
struct Statement {
  sqlite3_stmt *stmt = nullptr;
  Statement(sqlite3 *db, const char *sql) {
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr) != SQLITE_OK)
      throw std::runtime_error(sqlite3_errmsg(db));
  }
  ~Statement() { sqlite3_finalize(stmt); }
  void id(Id n) {
    if (sqlite3_bind_int64(stmt, 1, n) != SQLITE_OK)
      throw std::runtime_error("Cannot bind id");
  }
  void body(int col, const Json &j) {
    auto s = j.dump(-1, ' ', false, Json::error_handler_t::replace);
    if (sqlite3_bind_text64(stmt, col, s.data(), s.size(), SQLITE_TRANSIENT,
                            SQLITE_UTF8) != SQLITE_OK)
      throw std::runtime_error("Cannot bind report");
  }
  bool next() {
    int rc = sqlite3_step(stmt);
    if (rc == SQLITE_ROW)
      return true;
    if (rc == SQLITE_DONE)
      return false;
    throw std::runtime_error(sqlite3_errstr(rc));
  }
  Json json() {
    auto data = sqlite3_column_text(stmt, 0);
    if (!data)
      throw std::runtime_error("Unreadable report");
    return Json::parse(data, data + sqlite3_column_bytes(stmt, 0));
  }
};
} // namespace
void Store::exec(const char *sql) {
  if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) != SQLITE_OK)
    throw std::runtime_error(sqlite3_errmsg(db));
}
Store::Store(const fs::path &dir) {
  fs::create_directories(dir);
  reject_link(dir);
  const auto database = dir / "runs.sqlite";
  reject_link(database);
  try {
#ifdef _WIN32
    // Deny all sharing and never follow a reparse point at the lock itself.
    reject_link(dir / "lock");
    for (auto name : {"runs.sqlite-journal", "runs.sqlite-wal", "runs.sqlite-shm"})
      reject_link(dir / name);
    lock_handle = CreateFileW((dir / "lock").c_str(), GENERIC_READ | GENERIC_WRITE,
                              0, nullptr, OPEN_ALWAYS, FILE_FLAG_OPEN_REPARSE_POINT, nullptr);
    if (lock_handle == INVALID_HANDLE_VALUE)
#else
    lock_fd = open((dir / "lock").c_str(),
                   O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0600);
    if (lock_fd < 0 || flock(lock_fd, LOCK_EX | LOCK_NB))
#endif
      throw std::runtime_error(
          "Cannot lock state directory. Stop other controllers first.");
    if (sqlite3_open_v2(utf8(database).c_str(), &db,
                        SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE |
                            SQLITE_OPEN_NOFOLLOW,
                        nullptr) != SQLITE_OK)
      throw std::runtime_error("Cannot open local database");
    exec("PRAGMA busy_timeout=500; PRAGMA max_page_count=65536; PRAGMA "
         "synchronous=FULL;"
         "CREATE TABLE IF NOT EXISTS runs(id INTEGER PRIMARY KEY "
         "AUTOINCREMENT, body TEXT NOT NULL, summary TEXT NOT NULL);");
    // A restarted process cannot certify partial evidence or safely resume a
    // build.
    for (const auto &summary : list()) {
      if (summary.at("status") == "QUEUED" || summary.at("status") == "RUNNING") {
        // Summary rows intentionally omit bodies and browser artifacts.
        auto job = get(summary.at("id"));
        interrupt(job, "ERROR",
                  "Controller interrupted. Start a new comparison.");
        save(job);
      }
    }
  } catch (...) {
    sqlite3_close(db);
    unlock();
    throw;
  }
}
Store::~Store() {
  sqlite3_close(db);
  unlock();
}
void Store::unlock() {
#ifdef _WIN32
  if (lock_handle && lock_handle != INVALID_HANDLE_VALUE)
    CloseHandle(lock_handle);
#else
  if (lock_fd >= 0)
    close(lock_fd);
#endif
}
Json Store::get(Id n) {
  Statement s(db, "SELECT body FROM runs WHERE id=?");
  s.id(n);
  if (!s.next())
    throw Problem(404, "Unknown run");
  return s.json();
}
Json Store::list() {
  Statement s(db, "SELECT summary FROM runs ORDER BY id DESC");
  Json items = Json::array();
  while (s.next())
    items.push_back(s.json());
  return items;
}
Id Store::add(Json &job) {
  exec("BEGIN IMMEDIATE");
  try {
    exec("INSERT INTO runs(body,summary) VALUES('{}','{}')");
    Id id = sqlite3_last_insert_rowid(db);
    job["id"] = id;
    save(job);
    exec("DELETE FROM runs WHERE id NOT IN (SELECT id FROM runs ORDER BY id "
         "DESC LIMIT 20) AND json_extract(body,'$.status') NOT IN "
         "('RUNNING','QUEUED');COMMIT");
    return id;
  } catch (...) {
    exec("ROLLBACK");
    throw;
  }
}
void Store::save(const Json &job) {
  Statement s(db, "UPDATE runs SET body=?2,summary=?3 WHERE id=?1");
  s.id(job.at("id"));
  s.body(2, job);
  auto summary = job;
  for (auto &item : summary.at("checks")) {
    item.erase("traces");
    item.erase("baseline");
    item.erase("candidate");
  }
  s.body(3, summary);
  s.next();
  if (sqlite3_changes(db) != 1)
    throw std::runtime_error("Run missing from storage");
}
} // namespace checkit
