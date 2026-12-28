#include "checkit.hpp"
#include <iostream>
#include <sys/stat.h>

using namespace checkit;
namespace {
int usage() {
  std::cerr << "From the CheckIT project root:\n"
               "  checkit serve [--port 3000]\n"
               "  checkit compare api|web control|regression\n"
               "  checkit compare --request FILE\n"
               "Options: --state DIR (default .checkit), --trusted-imports,\n"
               "           --trusted-web-imports\n";
  return 2;
}
} // namespace
int main(int argc, char **argv) {
  umask(0077);
  try {
    std::vector<std::string> args;
    fs::path dir = ".checkit", file;
    int port = 3000;
    bool imports = false, web_imports = false;
    for (int i = 1; i < argc; i++) {
      std::string arg = argv[i];
      if (arg == "--trusted-imports")
        imports = true;
      else if (arg == "--trusted-web-imports")
        web_imports = true;
      else if (arg == "--port" && i + 1 < argc)
        port = std::stoi(argv[++i]);
      else if (arg == "--state" && i + 1 < argc)
        dir = argv[++i];
      else if (arg == "--request" && i + 1 < argc)
        file = argv[++i];
      else
        args.push_back(arg);
    }
    if (args.empty() || port < 1024 || port > 65535)
      return usage();
    if (args[0] == "serve" && args.size() == 1) {
      Controller controller(dir, imports, web_imports);
      serve(controller, port);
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
