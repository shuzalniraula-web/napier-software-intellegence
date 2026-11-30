.PHONY: build run test check release

build:
	cargo build

run:
	cargo run

test:
	cargo test

check:
	cargo fmt --check
	cargo clippy -- -D warnings
	cargo test

release:
	cargo build --release
