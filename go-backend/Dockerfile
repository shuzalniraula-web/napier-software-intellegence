FROM golang:1.21-alpine AS builder
WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -o /nykst-backend ./main.go

FROM alpine:latest
RUN apk --no-add add ca-certificates
WORKDIR /app
COPY --from=builder /nykst-backend /usr/local/bin/nykst-backend
EXPOSE 8080 50052
CMD ["nykst-backend"]
