// Content script injetado sob demanda para capturar conteudo da pagina
// Converte HTML → Markdown estruturado (headings, links, tabelas, forms, imgs)
(function () {
  function htmlToMarkdown(root) {
    const out = [];

    function walk(node, depth) {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.textContent.replace(/\s+/g, " ");
        if (t.trim()) out.push(t);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const el = node;
      const tag = el.tagName.toLowerCase();
      const style = window.getComputedStyle(el);

      // Pula elementos invisiveis, scripts, styles
      if (style.display === "none" || style.visibility === "hidden") return;
      if (["script", "style", "noscript", "svg", "iframe", "template"].includes(tag)) return;

      // Headings
      if (/^h[1-6]$/.test(tag)) {
        const level = parseInt(tag[1]);
        const text = el.innerText.trim();
        if (text) out.push("\n" + "#".repeat(level) + " " + text + "\n");
        return;
      }

      // Links
      if (tag === "a") {
        const href = el.getAttribute("href") || "";
        const text = el.innerText.trim();
        if (text && href && !href.startsWith("javascript:")) {
          const fullHref = href.startsWith("http") ? href : new URL(href, location.href).href;
          out.push("[" + text + "](" + fullHref + ")");
        } else if (text) {
          out.push(text);
        }
        return;
      }

      // Imagens
      if (tag === "img") {
        const alt = el.getAttribute("alt") || el.getAttribute("title") || "";
        const src = el.getAttribute("src") || "";
        if (alt) out.push("[img: " + alt + "]");
        else if (src) out.push("[img: " + src.substring(0, 80) + "]");
        return;
      }

      // Tabelas
      if (tag === "table") {
        out.push("\n");
        const rows = el.querySelectorAll("tr");
        rows.forEach((tr, ri) => {
          const cells = tr.querySelectorAll("th, td");
          const rowText = Array.from(cells).map(c => c.innerText.trim().replace(/\n/g, " ")).join(" | ");
          out.push("| " + rowText + " |");
          if (ri === 0) {
            out.push("| " + Array.from(cells).map(() => "---").join(" | ") + " |");
          }
        });
        out.push("\n");
        return;
      }

      // Listas
      if (tag === "li") {
        const parent = el.parentElement;
        const isOrdered = parent && parent.tagName.toLowerCase() === "ol";
        const idx = isOrdered ? Array.from(parent.children).indexOf(el) + 1 : null;
        const prefix = isOrdered ? idx + ". " : "- ";
        out.push("\n" + prefix + el.innerText.trim().replace(/\n/g, " "));
        return;
      }
      if (tag === "ul" || tag === "ol") {
        out.push("\n");
        Array.from(el.children).forEach(child => walk(child, depth + 1));
        out.push("\n");
        return;
      }

      // Formularios - captura campos
      if (tag === "input" || tag === "textarea" || tag === "select") {
        const type = el.getAttribute("type") || tag;
        const name = el.getAttribute("name") || el.getAttribute("id") || "";
        const placeholder = el.getAttribute("placeholder") || "";
        const value = el.value || "";
        const label = name || placeholder || type;
        if (tag === "select") {
          const selected = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex].text : "";
          out.push("[campo " + label + ": " + selected + "]");
        } else if (type !== "hidden") {
          out.push("[campo " + label + (value ? ": " + value : "") + "]");
        }
        return;
      }

      // Botoes
      if (tag === "button" || (tag === "input" && (el.type === "submit" || el.type === "button"))) {
        const text = el.innerText || el.value || "";
        if (text.trim()) out.push("[botao: " + text.trim() + "]");
        return;
      }

      // Blockquote
      if (tag === "blockquote") {
        const text = el.innerText.trim();
        if (text) out.push("\n> " + text.replace(/\n/g, "\n> ") + "\n");
        return;
      }

      // Codigo
      if (tag === "pre" || tag === "code") {
        const text = el.innerText.trim();
        if (text) {
          if (tag === "pre" || text.includes("\n")) {
            out.push("\n```\n" + text + "\n```\n");
          } else {
            out.push("`" + text + "`");
          }
        }
        return;
      }

      // Paragrafos e divs - quebra de linha
      if (tag === "p" || tag === "br") {
        out.push("\n");
      }

      // Recursa nos filhos
      Array.from(el.childNodes).forEach(child => walk(child, depth + 1));

      if (tag === "p" || tag === "div" || tag === "section" || tag === "article") {
        out.push("\n");
      }
    }

    walk(root, 0);

    // Limpa: remove linhas vazias consecutivas, trim
    return out.join("")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]+/g, " ")
      .trim();
  }

  // Captura meta informacoes
  const meta = {};
  document.querySelectorAll("meta[name], meta[property]").forEach(m => {
    const key = m.getAttribute("name") || m.getAttribute("property");
    const val = m.getAttribute("content");
    if (key && val && !key.startsWith("viewport")) meta[key] = val;
  });

  const markdown = htmlToMarkdown(document.body);
  const metaStr = Object.keys(meta).length > 0
    ? "\n\nMeta: " + Object.entries(meta).map(([k, v]) => k + "=" + v).join(", ")
    : "";

  return {
    title: document.title || "",
    url: window.location.href || "",
    text: markdown + metaStr,
    format: "markdown"
  };
})();
