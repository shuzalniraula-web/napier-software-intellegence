use crate::site;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

pub struct Response {
    status: &'static str,
    content_type: &'static str,
    body: &'static [u8],
}

pub fn run(address: &str) -> std::io::Result<()> {
    let listener = TcpListener::bind(address)?;

    for connection in listener.incoming() {
        match connection {
            Ok(stream) => {
                std::thread::spawn(move || {
                    if let Err(error) = handle(stream) {
                        eprintln!("Request failed: {error}");
                    }
                });
            }
            Err(error) => eprintln!("Connection failed: {error}"),
        }
    }

    Ok(())
}

fn handle(mut stream: TcpStream) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;

    let mut buffer = [0_u8; 8192];
    let bytes_read = stream.read(&mut buffer)?;
    let request = String::from_utf8_lossy(&buffer[..bytes_read]);
    let request_line = request.lines().next().unwrap_or_default();
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or_default();
    let target = parts.next().unwrap_or("/");
    let path = target.split('?').next().unwrap_or("/");

    let response = response_for(method, path);
    let headers = format!(
        "HTTP/1.1 {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nConnection: close\r\n\r\n",
        response.status,
        response.content_type,
        response.body.len()
    );

    stream.write_all(headers.as_bytes())?;
    if method != "HEAD" {
        stream.write_all(response.body)?;
    }
    stream.flush()
}

fn response_for(method: &str, path: &str) -> Response {
    if method != "GET" && method != "HEAD" {
        return Response {
            status: "405 Method Not Allowed",
            content_type: "text/plain; charset=utf-8",
            body: b"Method not allowed\n",
        };
    }

    match path {
        "/" | "/index.html" => Response {
            status: "200 OK",
            content_type: "text/html; charset=utf-8",
            body: site::HTML.as_bytes(),
        },
        "/styles.css" => Response {
            status: "200 OK",
            content_type: "text/css; charset=utf-8",
            body: site::CSS.as_bytes(),
        },
        "/favicon.svg" => Response {
            status: "200 OK",
            content_type: "image/svg+xml",
            body: site::ICON.as_bytes(),
        },
        "/health" => Response {
            status: "200 OK",
            content_type: "text/plain; charset=utf-8",
            body: b"ok\n",
        },
        _ => Response {
            status: "404 Not Found",
            content_type: "text/plain; charset=utf-8",
            body: b"Not found\n",
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serves_the_site_and_assets() {
        for path in ["/", "/index.html", "/styles.css", "/favicon.svg", "/health"] {
            let response = response_for("GET", path);
            assert_eq!(response.status, "200 OK", "route failed: {path}");
            assert!(!response.body.is_empty(), "empty route: {path}");
        }
    }

    #[test]
    fn handles_queries_and_unknown_routes() {
        assert_eq!(response_for("GET", "/?ref=readme").status, "200 OK");
        assert_eq!(response_for("GET", "/missing").status, "404 Not Found");
        assert_eq!(
            response_for("POST", "/").status,
            "405 Method Not Allowed"
        );
    }
}
