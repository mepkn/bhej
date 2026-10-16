FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /blobstore .

# No shell, no package manager, runs as a non-root user.
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /blobstore /blobstore
ENV LISTEN_ADDR=0.0.0.0:8091 BLOB_DIR=/data
USER 1000:1000
ENTRYPOINT ["/blobstore"]
