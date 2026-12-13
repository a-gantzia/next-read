.PHONY: data train lint test serve

data:   ## goodbooks-10k ratings and metadata (~100 MB)
	test -d data/goodbooks-10k || git clone --depth 1 https://github.com/zygmuntz/goodbooks-10k data/goodbooks-10k

train: data   ## train, evaluate, and export the browser model to site/data (~1 minute)
	python training/recsys.py --data-dir data/goodbooks-10k
	python training/plot.py

lint:   ## ruff for Python, ESLint for the browser code
	ruff check . && ruff format --check .
	npm ci && npm run lint

test:
	pytest
	node --test tests/*.test.mjs

serve:   ## open http://localhost:8000
	python -m http.server 8000 --directory site
