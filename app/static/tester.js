const state = {
  catalog: null,
  selected: null,
};

const els = {
  search: document.getElementById("search"),
  list: document.getElementById("catalog-list"),
  empty: document.getElementById("empty"),
  detail: document.getElementById("detail"),
  banner: document.getElementById("erp-banner"),
  result: document.getElementById("result"),
};

function showResult(text) {
  els.result.textContent = text;
}

async function loadCatalog() {
  const [catalogRes, statusRes] = await Promise.all([
    fetch("/api/catalog"),
    fetch("/api/erp/status"),
  ]);
  state.catalog = await catalogRes.json();
  const status = await statusRes.json();
  els.banner.hidden = false;
  els.banner.textContent = status.message || "ERP статусът не е получен.";
  renderList();
}

function matches(ep, q) {
  if (!q) return true;
  const hay = [ep.id, ep.title, ep.path, ep.summary, ep.method, ep.group].join(" ").toLowerCase();
  return hay.includes(q);
}

function renderList() {
  const q = (els.search.value || "").trim().toLowerCase();
  els.list.innerHTML = "";
  for (const group of state.catalog.groups) {
    const items = state.catalog.endpoints.filter((ep) => ep.group === group.id && matches(ep, q));
    if (!items.length) continue;
    const title = document.createElement("p");
    title.className = "group-title";
    title.textContent = group.title;
    els.list.appendChild(title);
    for (const ep of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "catalog-item" + (state.selected && state.selected.id === ep.id ? " active" : "");
      btn.innerHTML = `<strong>${ep.title}</strong><small>${ep.method} ${ep.path}</small><small>${ep.available ? "наличен" : "недостъпен на живо"}</small>`;
      btn.addEventListener("click", () => selectEndpoint(ep.id));
      els.list.appendChild(btn);
    }
  }
}

function selectEndpoint(id) {
  state.selected = state.catalog.endpoints.find((ep) => ep.id === id) || null;
  renderList();
  if (!state.selected) return;
  const ep = state.selected;
  els.empty.hidden = true;
  els.detail.hidden = false;
  document.getElementById("detail-group").textContent = ep.group;
  document.getElementById("detail-title").textContent = ep.title;
  document.getElementById("detail-summary").textContent = ep.summary;
  document.getElementById("detail-route").textContent = `${ep.method} ${ep.path}`;
  document.getElementById("detail-status").textContent = ep.available
    ? "Наличен за изпълнение."
    : "Договорът е показан. Живото извикване е недостъпно.";
  const unavailable = document.getElementById("detail-unavailable");
  unavailable.hidden = !ep.unavailable_reason;
  unavailable.textContent = ep.unavailable_reason || "";
  const write = document.getElementById("detail-write");
  write.hidden = !ep.write_warning;
  write.textContent = ep.write_warning || "";

  const paramFields = document.getElementById("param-fields");
  paramFields.innerHTML = "";
  for (const param of ep.params || []) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    wrap.innerHTML = `<label for="p-${param.name}">${param.name}${param.required ? " *" : ""}</label>
      <input id="p-${param.name}" name="${param.name}" ${param.required ? "required" : ""} placeholder="${param.description || ""}">`;
    paramFields.appendChild(wrap);
  }

  const bodyFields = document.getElementById("body-fields");
  bodyFields.innerHTML = "";
  if (ep.body) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    wrap.innerHTML = `<label for="body-json">JSON тяло</label>
      <textarea id="body-json" rows="6">${JSON.stringify(ep.body.example || {}, null, 2)}</textarea>`;
    bodyFields.appendChild(wrap);
  }

  document.getElementById("run-btn").disabled = !ep.available;
  document.getElementById("contract-btn").hidden = ep.available;
}

function buildUrl(ep) {
  const url = new URL(ep.path, window.location.origin);
  for (const param of ep.params || []) {
    const input = document.getElementById(`p-${param.name}`);
    const value = input ? input.value.trim() : "";
    if (param.required && !value) {
      throw new Error(`Липсва ${param.name}`);
    }
    if (value) url.searchParams.set(param.name, value);
  }
  return url;
}

async function send(ep, { allowUnavailable }) {
  if (!ep.available && !allowUnavailable) {
    showResult(ep.unavailable_reason || "Недостъпен.");
    return;
  }
  const url = buildUrl(ep);
  const options = { method: ep.method, headers: {} };
  if (ep.body) {
    options.headers["Content-Type"] = "application/json";
    options.body = document.getElementById("body-json").value;
  }
  if (ep.write_warning && !window.confirm(`${ep.write_warning}\n\nДа се изпрати ли заявката?`)) {
    showResult("Заявката е отказана. Нищо не е записано.");
    return;
  }
  const response = await fetch(url, options);
  const text = await response.text();
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch (_) {}
  showResult(`HTTP ${response.status}\n${pretty}`);
}

document.getElementById("run-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = document.getElementById("run-btn");
  if (button.disabled) return;
  button.disabled = true;
  try {
    await send(state.selected, { allowUnavailable: false });
  } catch (err) {
    showResult(String(err.message || err));
  } finally {
    button.disabled = !(state.selected && state.selected.available);
  }
});

document.getElementById("contract-btn").addEventListener("click", async () => {
  try {
    await send(state.selected, { allowUnavailable: true });
  } catch (err) {
    showResult(String(err.message || err));
  }
});

document.getElementById("custom-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const method = document.getElementById("custom-method").value;
  const path = document.getElementById("custom-path").value.trim() || "/";
  const body = document.getElementById("custom-body").value.trim();
  const options = { method, headers: {} };
  if (method !== "GET" && body) {
    options.headers["Content-Type"] = "application/json";
    options.body = body;
  }
  const target = new URL(path, window.location.origin).pathname.replace(/\/+$/, "");
  const known = state.catalog && state.catalog.endpoints.find((ep) => ep.write_warning && ep.method === method && ep.path === target);
  if (known && !window.confirm(`${known.write_warning}\n\nДа се изпрати ли заявката?`)) {
    showResult("Заявката е отказана. Нищо не е записано.");
    return;
  }
  const response = await fetch(path, options);
  const text = await response.text();
  let pretty = text;
  try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch (_) {}
  showResult(`HTTP ${response.status}\n${pretty}`);
});

els.search.addEventListener("input", renderList);
loadCatalog().catch((err) => showResult(String(err)));
