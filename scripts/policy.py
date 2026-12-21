#!/usr/bin/env python3
"""Check rendered Docker Compose policy before a container starts. Accepts JSON on stdin."""
import json
import sys


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(config):
    services = config["services"]
    require(set(services) == {"blue", "green", "preview", "gateway"}, "Unexpected services")
    require(config["networks"]["backplane"]["internal"], "Worker network must be internal")
    for name, service in services.items():
        require(service["user"] == "10001:10001", f"{name}: expected non-root UID and GID")
        require(service.get("read_only"), f"{name}: expected read-only root filesystem")
        require("ALL" in service.get("cap_drop", []) and not service.get("cap_add"), f"{name}: capabilities")
        require(not service.get("privileged") and not service.get("devices"), f"{name}: privileged")
        require("no-new-privileges:true" in service.get("security_opt", []), f"{name}: privilege escalation")
        require(not service.get("network_mode") and not service.get("pid"), f"{name}: host namespaces")
        require(not service.get("volumes_from"), f"{name}: volume inheritance")
        require(service["image"] == "release-lab:local", f"{name}: unexpected image")
        ports = service.get("ports", [])
        volumes = service.get("volumes", [])
        if name == "gateway":
            require(len(ports) == 1 and ports[0]["host_ip"] == "127.0.0.1"
                    and str(ports[0]["published"]) == "8080" and ports[0]["target"] == 8080,
                    "Expose only localhost:8080")
            require(len(volumes) == 2 and {(v["type"], v["source"], v["target"]) for v in volumes}
                    == {("volume", "routing", "/data"), ("volume", "audit", "/audit")},
                    "Keep credentials separate from audit events")
        else:
            require(not ports and not volumes, f"{name}: unexpected worker port or mount")
            require(set(service["networks"]) == {"backplane"}, f"{name}: network isolation")


if __name__ == "__main__":
    verify(json.load(sys.stdin))
    print("PASS  rendered Compose policy")
