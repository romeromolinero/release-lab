# 19 tests passed. Why did the Docker build fail?

[Español](./README.es.md) · [Run the experiment](./reproduce.sh) · [Release Lab](../../README.md)

## Two builds, two environments

In a personal project, I used GitHub Actions to test a Java 21 and Spring Boot API with PostgreSQL. A second step built the image, started the services with Docker Compose and sent an HTTP request to the API.

| Evidence from the original pipeline | First run | After the change |
| --- | --- | --- |
| Maven tests on the runner | 14 tests and 5 integration tests passed | All 19 passed |
| Maven Wrapper inside the Docker build | Distribution checksum failed | Verification passed |
| Compose and HTTP smoke test | Blocked by the image build | Passed |

The first run gave me a useful clue. The failure happened before Maven started **inside the image**, even though Maven had already completed its work **on the runner**. I needed to compare those two environments.

## The difference was the archive

The project used Maven Wrapper 3.3.4 in `only-script` mode, with a distribution URL ending in `.zip` and a pinned SHA-256 checksum. With a cold cache, this version selects a `.tar.gz` file if `unzip` is missing. The two archives can hold the same files while having different bytes. Verification correctly rejected the unexpected archive.

The fix was to install `unzip` in the Docker **build stage** before invoking the wrapper. The pinned checksum stayed in place. The final Java runtime image only needed the application JAR from the builder.

## Reproduce the decision locally

From the repository root, on Linux or Ubuntu under WSL, use Bash, GNU coreutils, grep, curl, zip, unzip, gzip and tar. The temporary directory under `/tmp` must allow execution.

```bash
bash labs/maven-wrapper/reproduce.sh
```

The script generates two local archives containing the same tiny executable. It runs the real Apache wrapper in two fresh temporary homes and changes whether the child process can find `unzip`. Curl is restricted to local files. The host configuration and Maven cache stay untouched.

```text
PASS 1/2   without unzip   tar.gz requested   checksum rejected as expected
PASS 2/2   with unzip      zip requested      checksum verified and fixture started
```

The first check requires both the expected archive and the specific validation error. An unrelated failure fails the lab. The second check requires the ZIP and a marker from the executable inside it.

The simulation stops at the wrapper bootstrap. It uses a stand-in for Maven and runs without a JDK, Docker, the original project or a network connection. The [workflow](../../.github/workflows/checks.yml) repeats these two checks. The 19 application tests belong to the original project.

## What I would check in another pipeline

1. Identify the first failing command and where it ran.
2. Compare the wrapper version, available tools and cache state in both environments.
3. Check the exact archive against the trusted checksum for that file.
4. Build the image from a clean environment and exercise an HTTP endpoint.

## Sources

- [Apache Maven Wrapper issue 425](https://github.com/apache/maven-wrapper/issues/425) documents this behavior in 3.3.4.
- [Apache Maven Wrapper configuration](https://maven.apache.org/tools-archives/wrapper-3.3.4/maven-wrapper-plugin/wrapper-mojo.html) describes `distributionSha256Sum`.
- [Upstream script](https://github.com/apache/maven-wrapper/blob/maven-wrapper-3.3.4/maven-wrapper-distribution/src/resources/only-mvnw) at tag `maven-wrapper-3.3.4`. The unmodified template is included with its [license](./vendor/apache-maven-wrapper/LICENSE) and [notice](./vendor/apache-maven-wrapper/NOTICE).
