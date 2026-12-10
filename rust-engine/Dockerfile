FROM rust:1.71-slim AS builder
WORKDIR /app
COPY Cargo.toml Cargo.toml
COPY src ./src
COPY proto ./proto
RUN cargo build --release

FROM debian:bookworm-slim
WORKDIR /app
COPY --from=builder /app/target/release/nykst-engine /usr/local/bin/nykst-engine
EXPOSE 50051
CMD ["nykst-engine"]
