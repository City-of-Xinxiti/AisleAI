FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -o /gateway ./cmd/gateway

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /gateway /gateway
USER 65532:65532
ENV GATEWAY_ADDR=:8090
HEALTHCHECK --interval=15s --timeout=3s CMD ["/gateway","health"]
EXPOSE 8090
ENTRYPOINT ["/gateway"]
