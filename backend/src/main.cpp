#include "checkit.hpp"
#include <iostream>
#include "paths.hpp"
#ifndef _WIN32
#include <sys/stat.h>
#endif

using namespace checkit;
namespace {
int usage() {
  std::cerr << "From the CheckIT project root:\n"
               "  checkit serve [--port 3000]\n"
               "  checkit compare api|web control|regression\n"
               "  checkit compare --request FILE\n"
               "Options: --state DIR\n"
#ifdef _WIN32
               "Run without arguments to open the local dashboard.\n"
#else
               "Linux: --trusted-imports, --trusted-web-imports\n"
#endif
      ;
  return 2;
}
#ifdef _WIN32
fs::path local_state() {
  std::wstring folder(32768, L'\0');
  const auto size = GetEnvironmentVariableW(L"LOCALAPPDATA", folder.data(),
                                             static_cast<DWORD>(folder.size()));
  if (!size || size >= folder.size())
    throw std::runtime_error("Cannot locate your Local AppData folder");
  folder.resize(size);
  return fs::path(folder) / "CheckIT";
}

void select_runtime() {
  std::wstring module(32768, L'\0');
  const auto size = GetModuleFileNameW(nullptr, module.data(), static_cast<DWORD>(module.size()));
  if (!size || size >= module.size())
    throw std::runtime_error("Cannot locate the CheckIT installation");
  module.resize(size);
  const auto root = fs::path(module).parent_path();
  if (fs::exists(root / "REVISION")) {
    if (!fs::is_regular_file(root / "node.exe") ||
        !fs::is_regular_file(root / "runners/run.mjs"))
      throw std::runtime_error("Extract the complete CheckIT ZIP before starting");
    fs::current_path(root);
  } else if (!fs::is_regular_file("CMakeLists.txt") ||
             !fs::is_regular_file("runners/run.mjs")) {
    throw std::runtime_error("Run the development binary from the source directory");
  }
}
#endif
} // namespace
#ifdef _WIN32
int wmain(int argc, wchar_t **argv) {
#else
int main(int argc, char **argv) {
  umask(0077);
#endif
  try {
    std::vector<std::string> args;
    fs::path file;
#ifdef _WIN32
    auto dir = local_state();
    const bool open_browser = argc == 1;
    if (open_browser)
      args.emplace_back("serve");
#else
    fs::path dir = ".checkit";
    const bool open_browser = false;
#endif
    int port = 3000;
    bool imports = false, web_imports = false;
    for (int i = 1; i < argc; i++) {
      std::string arg = utf8(argv[i]);
      if (arg == "--trusted-imports")
        imports = true;
      else if (arg == "--trusted-web-imports")
        web_imports = true;
      else if (arg == "--port" && i + 1 < argc)
        port = std::stoi(utf8(argv[++i]));
      else if (arg == "--state" && i + 1 < argc)
        dir = argv[++i];
      else if (arg == "--request" && i + 1 < argc)
        file = argv[++i];
      else
        args.push_back(arg);
    }
    if (args.empty() || port < 1024 || port > 65535)
      return usage();
#ifdef _WIN32
    if (imports || web_imports)
      throw std::runtime_error("Trusted imports require the Linux controller with Docker. See the WSL 2 guide.");
    dir = fs::absolute(dir);
    if (!file.empty())
      file = fs::absolute(file);
    select_runtime();
#endif
    if (args[0] == "serve" && args.size() == 1) {
      Controller controller(dir, imports, web_imports);
      serve(controller, port, open_browser);
      return 0;
    }
    if (args[0] != "compare")
      return usage();
    Json request;
    Upload files;
    if (args.size() == 3 && file.empty()) {
      request = {
          {"project", args[1] == "api" ? "Atlas inventory" : "Railway booking"},
          {"kind", args[1]},
          {"scenario", args[2]}};
    } else if (args.size() == 1 && !file.empty()) {
      request = parse(read(file, max_manifest));
      if (request.value("scenario", "") == "zip" &&
          (request.value("kind", "") == "web" ? web_imports : imports)) {
        files.baseline =
            read(request.at("baselinePath").get<std::string>(), max_upload);
        files.candidate =
            read(request.at("candidatePath").get<std::string>(), max_upload);
        request.erase("baselinePath");
        request.erase("candidatePath");
      }
    } else
      return usage();
    Controller controller(dir, imports, web_imports);
    auto queued = controller.submit(request, files);
    auto report = controller.wait(queued.at("id"));
    std::cout << report.dump(2) << '\n';
    auto status = report.at("status");
    if (status == "PASS")
      return 0;
    if (status == "FAIL")
      return 1;
    if (status == "INCONCLUSIVE")
      return 3;
    return 2;
  } catch (const std::exception &e) {
    log({{"event", "error"}, {"message", e.what()}});
    return 2;
  }
}
