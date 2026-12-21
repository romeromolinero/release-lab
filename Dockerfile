FROM eclipse-temurin:21-jdk-jammy AS compiler
WORKDIR /workspace
COPY src/lab/ src/lab/
RUN mkdir -p classes && javac --release 21 -Xlint:all -Werror -d classes src/lab/*.java

FROM eclipse-temurin:21-jre-jammy
WORKDIR /app
RUN mkdir /data && touch /data/.init && chown -R 10001:10001 /data && chmod 700 /data
COPY --from=compiler /workspace/classes/ classes/
COPY web/index.html web/app.css web/app.js web/
USER 10001:10001
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=5s --start-period=5s --retries=5 \
  CMD ["java","-XX:+UseSerialGC","-Xmx24m","-cp","classes","lab.Health"]
ENTRYPOINT ["java","-XX:+UseSerialGC","-Xmx96m","-cp","classes"]
CMD ["lab.Gateway","8080","/data"]
