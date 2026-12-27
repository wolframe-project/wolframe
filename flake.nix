{
  description = "Wolframe dev shell";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs = { nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];
      forAll = f: nixpkgs.lib.genAttrs systems (s: f nixpkgs.legacyPackages.${s});
    in {
      devShells = forAll (pkgs: {
        # rustc brings the wasm32 target's std; lld links it. git and openssh are what the server uses
        # for repositories (and the tests, for one to talk to)
        default = pkgs.mkShell {
          packages = with pkgs; [ bun rustc cargo clippy rustfmt lld wasm-bindgen-cli binaryen git openssh ];
        };
      });
    };
}
