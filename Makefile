# Convenience targets for building, testing, and deploying the Supinators SAM app.
#
#   make build-local   # build the Lambda and embed the sample CSV
#   make sam-local     # build, then serve the API on http://127.0.0.1:3000
#   make sam-validate  # validate template.yaml
#   make deploy        # build, deploy, upload the CSV, publish the frontend
#   make refresh       # invoke the deployed Statcast ingest Lambda
#   make test          # backend + frontend test suites
#
# Requires the AWS SAM CLI (`sam`) on PATH for the sam-* targets.

SAM ?= sam
PORT ?= 3000

.PHONY: help sam-build build-local sam-local sam-validate deploy refresh test

help:
	@printf '%s\n' \
		'build-local   Build the SAM app and embed sample-data/four-seam-2026.csv' \
		'sam-local     Build, then run sam local start-api (PORT=$(PORT))' \
		'sam-build     Run sam build without the local CSV' \
		'sam-validate  Run sam validate' \
		'deploy        Build, deploy the stack, upload the CSV, and publish the frontend' \
		'refresh       Invoke the deployed Statcast ingest Lambda' \
		'test          Run the backend and frontend test suites'

sam-build:
	$(SAM) build

build-local:
	./scripts/build-local.sh

sam-local: build-local
	$(SAM) local start-api --env-vars sam.local.env.json --port $(PORT)

sam-validate:
	$(SAM) validate

deploy:
	./scripts/deploy.sh

refresh:
	./scripts/refresh.sh

test:
	cd backend && npm test
	cd frontend && npm test
