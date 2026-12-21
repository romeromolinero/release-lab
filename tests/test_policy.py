import unittest

from scripts.policy import verify


class PolicyTests(unittest.TestCase):
    def setUp(self):
        services = {}
        for name in ("blue", "green", "preview", "gateway"):
            services[name] = dict(image="release-lab:local", user="10001:10001", read_only=True,
                                  cap_drop=["ALL"], security_opt=["no-new-privileges:true"],
                                  networks={"backplane": None})
        services["gateway"].update(ports=[dict(host_ip="127.0.0.1", published="8080", target=8080)],
                                   volumes=[dict(type="volume", source="routing", target="/data"), dict(type="volume", source="audit", target="/audit")])
        self.config = dict(services=services, networks={"backplane":{"internal":True}})
        self.services = services

    def test_allowed_runtime(self):
        verify(self.config)

    def test_deny_public_binding(self):
        self.services["gateway"]["ports"][0]["host_ip"] = "0.0.0.0"
        with self.assertRaises(ValueError):
            verify(self.config)

    def test_deny_worker_port(self):
        self.services["blue"]["ports"] = [{"target":8080}]
        with self.assertRaises(ValueError):
            verify(self.config)

    def test_deny_host_mount(self):
        self.services["green"]["volumes"] = [dict(type="bind", source="/example", target="/mnt")]
        with self.assertRaises(ValueError):
            verify(self.config)

    def test_deny_privilege_changes(self):
        for field, value in [("user","0:0"), ("privileged",True), ("cap_add",["ALL"]),
                             ("security_opt",[]), ("read_only",False)]:
            with self.subTest(field=field):
                self.setUp()
                self.services["gateway"][field] = value
                with self.assertRaises(ValueError):
                    verify(self.config)
