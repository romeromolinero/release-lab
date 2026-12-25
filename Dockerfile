FROM eclipse-temurin:25-jdk-jammy@sha256:511b1bc3d37a73f53a66a5bb38f15ec4564214eb4db3ecc3dad364352e7429e5 AS compiler
WORKDIR /workspace
COPY src/lab/ src/lab/
RUN mkdir -p classes && javac --release 21 -Xlint:all -Werror -d classes src/lab/*.java

FROM eclipse-temurin:25-jre-jammy@sha256:61902da0fe68cdaaf5f17c467b2caefad3fe5c82c8de7bc5a994b6d3cb32c9d0
# Apply available Ubuntu fixes before dropping privileges. The base digest is reviewed separately.
RUN apt-get -o Acquire::Retries=3 -o APT::Update::Error-Mode=any update \
 && DEBIAN_FRONTEND=noninteractive apt-get -y --no-install-recommends upgrade \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN mkdir /audit && touch /audit/.init && chown -R 10001:10001 /audit && mkdir /data && touch /data/.init && chown -R 10001:10001 /data && chmod 700 /data
COPY --from=compiler /workspace/classes/ classes/
COPY web/index.html web/app.css web/app.js web/Manrope.ttf web/OFL.txt web/
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=5 \
  CMD ["java","-XX:+UseSerialGC","-Xmx24m","-cp","classes","lab.Health"]
ENTRYPOINT ["java","-XX:+UseSerialGC","-Xmx96m","-cp","classes"]
CMD ["lab.Gateway","8080","/data"]
