/* Applique le thème avant le premier rendu (fichier externe : la CSP interdit les scripts inline). */
try { var t = localStorage.getItem("fe_theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* stockage indisponible */ }
