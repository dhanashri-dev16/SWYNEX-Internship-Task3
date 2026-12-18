// Public APIs (no API key needed): https://open-meteo.com
const GEO_URL = "https://geocoding-api.open-meteo.com/v1/search";
const WEATHER_URL = "https://api.open-meteo.com/v1/forecast";

const $ = (id) => document.getElementById(id);
const els = {
  form: $("search-form"),
  city: $("city"),
  suggestions: $("suggestions"),
  locate: $("locate"),
  unit: $("unit"),
  recent: $("recent"),
  loading: $("loading"),
  error: $("error"),
  errorMessage: $("error-message"),
  retry: $("retry"),
  dashboard: $("dashboard"),
};

// WMO weather codes -> label + emoji
const WEATHER_CODES = {
  0: ["Clear sky", "☀️", "🌙"],
  1: ["Mainly clear", "🌤️", "🌙"],
  2: ["Partly cloudy", "⛅", "☁️"],
  3: ["Overcast", "☁️", "☁️"],
  45: ["Fog", "🌫️", "🌫️"],
  48: ["Rime fog", "🌫️", "🌫️"],
  51: ["Light drizzle", "🌦️", "🌧️"],
  53: ["Drizzle", "🌦️", "🌧️"],
  55: ["Heavy drizzle", "🌧️", "🌧️"],
  56: ["Freezing drizzle", "🌧️", "🌧️"],
  57: ["Freezing drizzle", "🌧️", "🌧️"],
  61: ["Light rain", "🌦️", "🌧️"],
  63: ["Rain", "🌧️", "🌧️"],
  65: ["Heavy rain", "🌧️", "🌧️"],
  66: ["Freezing rain", "🌧️", "🌧️"],
  67: ["Freezing rain", "🌧️", "🌧️"],
  71: ["Light snow", "🌨️", "🌨️"],
  73: ["Snow", "❄️", "❄️"],
  75: ["Heavy snow", "❄️", "❄️"],
  77: ["Snow grains", "❄️", "❄️"],
  80: ["Rain showers", "🌦️", "🌧️"],
  81: ["Rain showers", "🌧️", "🌧️"],
  82: ["Violent showers", "⛈️", "⛈️"],
  85: ["Snow showers", "🌨️", "🌨️"],
  86: ["Heavy snow showers", "❄️", "❄️"],
  95: ["Thunderstorm", "⛈️", "⛈️"],
  96: ["Thunderstorm with hail", "⛈️", "⛈️"],
  99: ["Thunderstorm with hail", "⛈️", "⛈️"],
};

const state = {
  place: null, // { name, admin1, country, latitude, longitude }
  data: null,
  units: localStorage.getItem("units") || "metric",
};

/* ---------- Helpers ---------- */
const weatherInfo = (code, isDay = 1) => {
  const w = WEATHER_CODES[code] || ["Unknown", "❔", "❔"];
  return { label: w[0], icon: isDay ? w[1] : w[2] };
};
const tempUnit = () => (state.units === "metric" ? "°C" : "°F");
const windUnit = () => (state.units === "metric" ? "km/h" : "mph");
const round = (n) => Math.round(n);
const timeOf = (iso) =>
  new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/* ---------- Security helpers ---------- */

// 1. Escape text before putting it into innerHTML (prevents XSS)
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

// 2. Validate user input before using it in a request
const CITY_PATTERN = /^[\p{L}\p{M}\s.,'’()\-]{2,100}$/u;
function isValidCityInput(text) {
  return CITY_PATTERN.test(text);
}

// 3. Only accept data in the exact shape we expect (API responses and localStorage)
function sanitizePlace(p) {
  if (!p || typeof p !== "object") return null;
  const lat = Number(p.latitude), lon = Number(p.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  const text = (v) => (typeof v === "string" ? v.slice(0, 100) : "");
  return { name: text(p.name) || "Unknown", admin1: text(p.admin1), country: text(p.country), latitude: lat, longitude: lon };
}

// 4. Only talk to the APIs we trust
const ALLOWED_HOSTS = ["geocoding-api.open-meteo.com", "api.open-meteo.com"];
function assertTrustedUrl(url) {
  const u = new URL(url);
  if (u.protocol !== "https:" || !ALLOWED_HOSTS.includes(u.hostname)) {
    throw new Error("Blocked request to an untrusted address.");
  }
}

function debounce(fn, delay = 300) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), delay);
  };
}

async function fetchJSON(url) {
  assertTrustedUrl(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Server responded with status ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err.name === "AbortError") throw new Error("The request timed out. Check your connection.");
    if (err instanceof TypeError) throw new Error("Network error. Check your internet connection.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- UI states ---------- */
function setView(view) {
  els.loading.hidden = view !== "loading";
  els.error.hidden = view !== "error";
  els.dashboard.hidden = view !== "dashboard";
}

function showError(message) {
  els.errorMessage.textContent = message;
  setView("error");
}

/* ---------- Geocoding ---------- */
async function searchCities(query) {
  const url = `${GEO_URL}?name=${encodeURIComponent(query)}&count=5&language=en&format=json`;
  const data = await fetchJSON(url);
  return data.results || [];
}

const showSuggestions = debounce(async () => {
  const q = els.city.value.trim();
  if (!isValidCityInput(q)) {
    els.suggestions.hidden = true;
    return;
  }
  try {
    const results = (await searchCities(q)).map(sanitizePlace).filter(Boolean);
    els.suggestions.innerHTML = results
      .map(
        (r, i) =>
          `<li data-i="${i}">${escapeHTML(r.name)} <small>${escapeHTML([r.admin1, r.country].filter(Boolean).join(", "))}</small></li>`
      )
      .join("");
    els.suggestions._results = results;
    els.suggestions.hidden = results.length === 0;
  } catch {
    els.suggestions.hidden = true;
  }
});

/* ---------- Weather ---------- */
async function loadWeather(place) {
  state.place = place;
  setView("loading");

  const metric = state.units === "metric";
  const params = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,is_day",
    hourly: "temperature_2m,weather_code,is_day",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
    timezone: "auto",
    forecast_days: "7",
    temperature_unit: metric ? "celsius" : "fahrenheit",
    wind_speed_unit: metric ? "kmh" : "mph",
  });

  try {
    const data = await fetchJSON(`${WEATHER_URL}?${params}`);
    if (!data || !data.current || !data.hourly || !data.daily) {
      throw new Error("Unexpected response from the weather service.");
    }
    state.data = data;
    render();
    saveRecent(place);
    setView("dashboard");
  } catch (err) {
    showError(`Could not load weather. ${err.message}`);
  }
}

async function searchByName(name) {
  if (!isValidCityInput(name)) {
    showError("Please enter a valid city name (letters, spaces, and - ' . , only).");
    return;
  }
  setView("loading");
  try {
    const results = (await searchCities(name)).map(sanitizePlace).filter(Boolean);
    if (!results.length) {
      showError("No city found for that name. Try a different spelling.");
      return;
    }
    await loadWeather(results[0]);
  } catch (err) {
    showError(`Search failed. ${err.message}`);
  }
}

function useMyLocation() {
  if (!navigator.geolocation) {
    showError("Geolocation is not supported by your browser.");
    return;
  }
  setView("loading");
  navigator.geolocation.getCurrentPosition(
    (pos) =>
      loadWeather({
        name: "My location",
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
      }),
    () => showError("Location permission denied. Search for a city instead."),
    { timeout: 10000 }
  );
}

/* ---------- Render ---------- */
function render() {
  const { current, hourly, daily } = state.data;
  const info = weatherInfo(current.weather_code, current.is_day);
  const p = state.place;

  document.body.classList.toggle("night", !current.is_day);

  $("place").textContent = [p.name, p.admin1, p.country].filter(Boolean).join(", ");
  $("updated").textContent = `Updated ${timeOf(current.time)}`;
  $("icon").textContent = info.icon;
  $("temp").textContent = `${round(current.temperature_2m)}${tempUnit()}`;
  $("condition").textContent = info.label;
  $("feels").textContent = `${round(current.apparent_temperature)}${tempUnit()}`;
  $("humidity").textContent = `${current.relative_humidity_2m}%`;
  $("wind").textContent = `${round(current.wind_speed_10m)} ${windUnit()}`;
  $("sunrise").textContent = timeOf(daily.sunrise[0]);
  $("sunset").textContent = timeOf(daily.sunset[0]);
  $("rain").textContent = `${daily.precipitation_probability_max[0] ?? 0}%`;

  renderHourly(hourly, current.time);
  renderDaily(daily);
  els.unit.textContent = tempUnit();
}

function renderHourly(hourly, nowISO) {
  // Start from the current hour
  let start = hourly.time.findIndex((t) => t >= nowISO.slice(0, 13));
  if (start < 0) start = 0;
  const slice = (arr) => arr.slice(start, start + 24);

  const times = slice(hourly.time);
  const temps = slice(hourly.temperature_2m);
  const codes = slice(hourly.weather_code);
  const days = slice(hourly.is_day);

  $("hourly").innerHTML = times
    .map((t, i) => {
      const w = weatherInfo(codes[i], days[i]);
      const label = new Date(t).toLocaleTimeString([], { hour: "numeric" });
      return `<div class="hour"><div>${i === 0 ? "Now" : label}</div><span class="ic" title="${w.label}">${w.icon}</span><strong>${round(temps[i])}°</strong></div>`;
    })
    .join("");

  drawChart(times, temps);
}

function drawChart(times, temps) {
  const svg = $("chart");
  const W = 960, H = 190, padX = 24, padTop = 28, padBottom = 26;
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);

  const min = Math.min(...temps), max = Math.max(...temps);
  const range = max - min || 1;
  const x = (i) => padX + (i * (W - padX * 2)) / (temps.length - 1);
  const y = (v) => padTop + (1 - (v - min) / range) * (H - padTop - padBottom);

  const points = temps.map((v, i) => `${x(i)},${y(v)}`);
  const line = `M${points.join(" L")}`;
  const area = `${line} L${x(temps.length - 1)},${H - padBottom} L${x(0)},${H - padBottom} Z`;

  let labels = "";
  temps.forEach((v, i) => {
    if (i % 3 !== 0) return;
    const hr = new Date(times[i]).toLocaleTimeString([], { hour: "numeric" });
    labels += `<circle cx="${x(i)}" cy="${y(v)}" r="4"/>`;
    labels += `<text class="val" x="${x(i)}" y="${y(v) - 10}">${round(v)}°</text>`;
    labels += `<text x="${x(i)}" y="${H - 6}">${hr}</text>`;
  });

  svg.innerHTML = `<path class="area" d="${area}"/><path class="line" d="${line}"/>${labels}`;
}

function renderDaily(daily) {
  $("daily").innerHTML = daily.time
    .map((t, i) => {
      const w = weatherInfo(daily.weather_code[i], 1);
      const name =
        i === 0 ? "Today" : new Date(t + "T00:00").toLocaleDateString([], { weekday: "short", day: "numeric" });
      const rain = daily.precipitation_probability_max[i] ?? 0;
      return `
        <div class="day">
          <strong>${name}</strong>
          <span class="ic" title="${w.label}">${w.icon}</span>
          <span class="desc">${w.label} · 💧 ${rain}%</span>
          <span class="range"><strong>${round(daily.temperature_2m_max[i])}°</strong> <span class="lo">${round(daily.temperature_2m_min[i])}°</span></span>
        </div>`;
    })
    .join("");
}

/* ---------- Recent searches ---------- */
function getRecent() {
  try {
    const parsed = JSON.parse(localStorage.getItem("recent") || "[]");
    if (!Array.isArray(parsed)) return [];
    // Never trust stored data: re-validate every item
    return parsed.map(sanitizePlace).filter(Boolean).slice(0, 5);
  } catch {
    return [];
  }
}

function saveRecent(place) {
  if (place.name === "My location") return;
  const list = getRecent().filter((p) => !(p.name === place.name && p.country === place.country));
  list.unshift(place);
  localStorage.setItem("recent", JSON.stringify(list.slice(0, 5)));
  renderRecent();
}

function renderRecent() {
  const list = getRecent();
  els.recent.hidden = list.length === 0;
  els.recent.innerHTML =
    list.length === 0
      ? ""
      : `<span class="muted">Recent:</span>` +
        list.map((p, i) => `<button class="chip" data-i="${i}">${escapeHTML(p.name)}</button>`).join("");
}

/* ---------- Events ---------- */
els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  els.suggestions.hidden = true;
  const q = els.city.value.trim();
  if (q) searchByName(q);
});

els.city.addEventListener("input", showSuggestions);

els.suggestions.addEventListener("click", (e) => {
  const li = e.target.closest("li");
  if (!li) return;
  const place = sanitizePlace(els.suggestions._results[Number(li.dataset.i)]);
  if (!place) return;
  els.city.value = place.name;
  els.suggestions.hidden = true;
  loadWeather(place);
});

document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-box")) els.suggestions.hidden = true;
});

els.recent.addEventListener("click", (e) => {
  const chip = e.target.closest(".chip");
  if (chip) loadWeather(getRecent()[Number(chip.dataset.i)]);
});

els.locate.addEventListener("click", useMyLocation);

els.unit.addEventListener("click", () => {
  state.units = state.units === "metric" ? "imperial" : "metric";
  localStorage.setItem("units", state.units);
  els.unit.textContent = tempUnit();
  if (state.place) loadWeather(state.place);
});

els.retry.addEventListener("click", () => {
  if (state.place) loadWeather(state.place);
  else searchByName(els.city.value.trim() || "Pune");
});

/* ---------- Start ---------- */
els.unit.textContent = tempUnit();
renderRecent();
const last = getRecent()[0];
last ? loadWeather(last) : searchByName("Pune");
