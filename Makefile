# One-command checks (see README "Quick start" for the Windows equivalents).
.PHONY: test backend lint-backend frontend

test: backend frontend

backend:
	cd backend && python -m pytest -q

lint-backend:
	cd backend && ruff check .

frontend:
	cd frontend && npm test && npm run lint && npm run build
