ARG GO_IMAGE=golang:1.22-alpine
ARG ALPINE_IMAGE=alpine:3.20

FROM ${GO_IMAGE} AS build
ARG GOPROXY=https://proxy.golang.org,direct
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go models.json ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /generation .

FROM ${ALPINE_IMAGE}
RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 10001 app \
  && mkdir /data && chown app /data
COPY --from=build /generation /usr/local/bin/generation
USER app
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
ENTRYPOINT ["generation", "-config", "/etc/generation/config.yaml"]
