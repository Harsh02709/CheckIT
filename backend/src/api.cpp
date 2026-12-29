#include "checkit.hpp"
#include <httplib.h>
#ifdef _WIN32
#include <windows.h>
#include <shellapi.h>
#include <iostream>
#endif

namespace checkit {
using namespace httplib;
namespace {
void send(Response &res, const Json &data, int status = 200) {
  res.status = status;
  res.set_content(data.dump(-1, ' ', false, Json::error_handler_t::replace),
                  "application/json");
}
void error(Response &res, int code, const std::string &message) {
  send(res, {{"error", message}}, code);
}
Id number(const Request &req) { return std::stoll(req.matches[1]); }
Json submit(Controller &app, const Request &req) {
  if (req.is_multipart_form_data()) {
    auto &form = req.form;
    if (form.get_field_count("request") != 1 ||
        form.get_file_count("baseline") != 1 ||
        form.get_file_count("candidate") != 1 || form.files.size() != 2 ||
        form.fields.size() != 1)
      throw Problem(400, "Expected a request and two archives");
    Json payload = parse(form.get_field("request"));
    if (!payload.contains("scenario") || payload.at("scenario") != "zip")
      throw Problem(400, "Expected ZIP request");
    return app.submit(payload, {form.get_file("baseline").content,
                                form.get_file("candidate").content});
  }
  if (!req.get_header_value("Content-Type").starts_with("application/json"))
    throw Problem(415, "Expected JSON");
  return app.submit(parse(req.body));
}
} // namespace
void serve(Controller &app, int port, [[maybe_unused]] bool open_browser) {
  Server server;
  // cpp-httplib defaults to SO_REUSEPORT on Linux. Two independent
  // controllers would then share one origin and interleave their histories.
  server.set_socket_options([](socket_t socket) {
#ifdef _WIN32
    constexpr int option = SO_EXCLUSIVEADDRUSE;
#else
    constexpr int option = SO_REUSEADDR;
#endif
    if (!httplib::set_socket_opt(socket, SOL_SOCKET, option, 1))
      throw std::runtime_error("Cannot configure local listener");
  });
  server.new_task_queue = []() { return new ThreadPool(8, 8, 16); };
  server.set_payload_max_length(max_upload * 2 + 128 * 1024);
  server.set_read_timeout(10, 0).set_write_timeout(15, 0);
  server.set_default_headers(
      {{"Cache-Control", "no-store"},
       {"X-Content-Type-Options", "nosniff"},
       {"X-Frame-Options", "DENY"},
       {"Referrer-Policy", "no-referrer"},
       {"Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' "
        "'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors "
        "'none'"}});
  server.set_pre_routing_handler([port](const Request &req, Response &res) {
    auto host = req.get_header_value("Host");
    auto suffix = ":" + std::to_string(port);
    if ((host != "localhost" + suffix && host != "127.0.0.1" + suffix) ||
        (req.has_header("Origin") &&
         req.get_header_value("Origin") != "http://" + host) ||
        (req.method == "POST" && req.get_header_value("X-CheckIT") != "1")) {
      error(res, 403, "Only same-origin local requests are allowed");
      return Server::HandlerResponse::Handled;
    }
    return Server::HandlerResponse::Unhandled;
  });
  server.set_exception_handler(
      [](const Request &, Response &res, std::exception_ptr ep) {
        try {
          std::rethrow_exception(ep);
        } catch (const Problem &e) {
          error(res, e.status, e.what());
        } catch (const std::exception &e) {
          log({{"event", "api_error"}, {"message", e.what()}});
          error(res, 500, "Controller error");
        }
      });
  server.set_error_handler([](const Request &, Response &res) {
    if (res.body.empty())
      error(res, res.status,
            res.status == 413 ? "Request too large" : "Request rejected");
  });
  server.Get("/api/health",
             [&](auto &, auto &res) { send(res, app.health()); });
  server.Get("/api/manifests/(api|web)", [](const Request &req, Response &res) {
    send(res, defaults(req.matches[1].str()));
  });
  server.Get("/api/runs", [&](auto &, auto &res) { send(res, app.list()); });
  server.Get("/api/runs/([0-9]{1,18})",
             [&](auto &req, auto &res) { send(res, app.get(number(req))); });
  server.Post("/api/runs",
              [&](auto &req, auto &res) { send(res, submit(app, req), 202); });
  server.Post("/api/runs/([0-9]{1,18})/cancel", [&](auto &req, auto &res) {
    send(res, app.cancel(number(req)));
  });
  if (!server.set_mount_point("/", "apps/web/dist"))
    log({{"event", "ui_not_built"}});
  if (!server.bind_to_port("127.0.0.1", port))
    throw std::runtime_error("Cannot bind loopback port " + std::to_string(port));
  log({{"event", "listening"}, {"host", "127.0.0.1"}, {"port", port}});
#ifdef _WIN32
  if (open_browser) {
    const std::wstring url = L"http://127.0.0.1:" + std::to_wstring(port) + L"/";
    std::wcerr << L"Open " << url << L" in your browser. Keep this window open. Press Ctrl+C to stop.\n";
    const auto opened = ShellExecuteW(nullptr, L"open", url.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
    if (reinterpret_cast<INT_PTR>(opened) <= 32)
      log({{"event", "browser_unavailable"}, {"port", port}});
  }
#endif
  if (!server.listen_after_bind())
    throw std::runtime_error("Cannot listen on loopback");
}
} // namespace checkit
