# Painel de Domínio Técnico & Skills — Equipe Marina

Dashboard em HTML, CSS e JavaScript puros para acompanhamento de domínio técnico baseado **exclusivamente em Quizzes positivos (≥ 70%) e Certificações Oficiais**.

## Como abrir
Abra `index.html` diretamente no Chrome ou Edge (ou via Live Server no VS Code).

## Estrutura
- `js/data.js`: base real carregada (`catalog`, `employees`, `coreMandatoryIds`).
- `js/importer.js`: importação offline de `.xlsx`/`.zip` (aceita coluna opcional `Nota Quiz`).
- `js/app.js`: cálculo de score (60% Quizzes + 40% Certificações), 9-Box, Losango e Bus Factor.