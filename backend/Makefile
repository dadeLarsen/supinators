.PHONY: build-OutliersFunction build-RefreshFunction clean

# SAM invokes these targets from backend/ (the function's CodeUri) and copies
# $(ARTIFACTS_DIR) as the deployment package. Keeping the bundling in a script
# makes it usable outside SAM too (see the build:lambda npm script).
build-OutliersFunction:
	ARTIFACTS_DIR="$(ARTIFACTS_DIR)" ./scripts/build-lambda.sh

build-RefreshFunction:
	ARTIFACTS_DIR="$(ARTIFACTS_DIR)" \
	LAMBDA_ENTRY=src/refresh-handler.ts \
	LAMBDA_OUTFILE=refresh-handler.js \
	./scripts/build-lambda.sh

clean:
	rm -rf "$(ARTIFACTS_DIR)"
