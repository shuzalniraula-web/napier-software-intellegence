FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod main.go ./
RUN CGO_ENABLED=0 go build -o /worker .

FROM alpine:3.21
RUN apk add --no-cache ca-certificates
COPY --from=build /worker /worker
ENTRYPOINT ["/worker"]
