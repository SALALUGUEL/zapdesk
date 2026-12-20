// Tema claro/escuro aplicado antes de desenhar a tela (evita o "piscar" claro no modo escuro).
// Era um <script> inline em index.html; virou arquivo para a CSP do painel não precisar de 'unsafe-inline' (frente 144).
try { var t = localStorage.getItem('theme') || 'auto'; if (t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.dataset.theme = 'dark'; } catch (e) { /* sem localStorage: tema do sistema */ }
