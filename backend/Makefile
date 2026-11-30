.PHONY: build-OutliersFunction

build-OutliersFunction:
	npm ci
	npx esbuild src/handler.ts --bundle --platform=node --target=node22 --format=esm --outfile="$(ARTIFACTS_DIR)/index.mjs"
	mkdir -p "$(ARTIFACTS_DIR)/sample-data"
	cp ../sample-data/four-seam-2026.csv "$(ARTIFACTS_DIR)/sample-data/four-seam-2026.csv"
