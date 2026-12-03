const $ = (id) => document.getElementById(id);

function render(s) {
  $("connected").hidden = !s.running;
  $("setup").hidden = s.running;
  $("who").textContent = s.user ?? "";
  $("who-url").textContent = s.jiraUrl;
  if (!$("url").value) $("url").value = s.jiraUrl;
  $("error").textContent = s.error ?? "";
}

window.helper.onState(render);
window.helper.state().then(render);

$("setup").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("connect").disabled = true;
  $("connect").textContent = "Connecting…";
  $("error").textContent = "";
  const r = await window.helper.connect($("url").value, $("token").value);
  $("connect").disabled = false;
  $("connect").textContent = "Connect";
  if (r.ok) {
    $("token").value = "";
    if (!r.saved) $("error").textContent = "Connected, but this system cannot store the token securely — you will be asked again next time.";
  } else $("error").textContent = r.error;
});
$("one-click").addEventListener("click", async () => {
  $("one-click").disabled = true;
  $("error").textContent = "";
  const r = await window.helper.oneClick($("url").value);
  $("one-click").disabled = false;
  if (!r.ok) $("error").textContent = r.error;
  else if (!r.saved) $("error").textContent = "Connected, but this system cannot store the token securely — you will be asked again next time.";
});
$("token-page").addEventListener("click", async () => {
  const r = await window.helper.openTokenPage($("url").value);
  $("error").textContent = r.ok ? "" : r.error;
});
$("disconnect").addEventListener("click", () => window.helper.disconnect());
$("open-site").addEventListener("click", () => window.helper.openSite());
$("copy-site").addEventListener("click", async () => {
  await window.helper.copySite();
  $("copy-site").textContent = "Copied";
  setTimeout(() => { $("copy-site").textContent = "Copy link"; }, 1500);
});
