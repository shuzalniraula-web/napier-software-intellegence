mod server;
mod site;

use std::env;

fn main() {
    let port = env::var("PORT").unwrap_or_else(|_| "8080".to_owned());
    let address = format!("127.0.0.1:{port}");

    println!("Kerno is available at http://{address}");

    if let Err(error) = server::run(&address) {
        eprintln!("Kerno server stopped: {error}");
        std::process::exit(1);
    }
}
