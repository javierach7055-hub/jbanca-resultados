import fs from 'node:fs';
import path from 'node:path';

const GRANJA_OFICIAL_URL = 'https://granjamillonaria.com/hoy';
const RESULTADOS365_URL = 'https://resultados365.com/';

const LOTTERY_SOURCES = [
  // 9 loterías originales (LoteriaDeHoy)
  { id: 'lotto_activo', source: 'loteriadehoy', slug: 'lottoactivo' },
  { id: 'la_granjita', source: 'loteriadehoy', slug: 'lagranjita' },
  { id: 'guacharo_activo', source: 'loteriadehoy', slug: 'guacharoactivo' },
  { id: 'guacharito_millonario', source: 'loteriadehoy', slug: 'elguacharitomillonario' },
  { id: 'selva_plus', source: 'loteriadehoy', slug: 'selvaplus' },
  { id: 'lotto_internacional', source: 'loteriadehoy', slug: 'lottoactivordint' },
  { id: 'lotto_rd', source: 'loteriadehoy', slug: 'lottoactivordominicana' },
  { id: 'chance_animalitos', source: 'loteriadehoy', slug: 'chanceconanimalitos' },
  { id: 'ruleta_activa', source: 'loteriadehoy', slug: 'ruletaactiva' },

  // Loto Chaima y Granja Millonaria (con respaldo oficial en granjamillonaria.com/hoy + resultados365)
  { id: 'loto_chaima', source: 'loteriadehoy', slug: 'lotochaima' },
  {
    id: 'granja_millonaria',
    source: 'loteriadehoy',
    slug: 'granjamillionaria',
    useGranjaOficial: true
  },

  // Loterías en LottoResultados (el_granjazo con respaldo oficial en granjamillonaria.com/hoy + resultados365)
  { id: 'condor_gana', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/condor-gana' },
  { id: 'tropi_gana', source: 'lottoresultados', url: 'https://www.lottoresultados.com/resultados/animalitos/tropi-gana' },
  {
    id: 'el_granjazo',
    source: 'lottoresultados',
    url: 'https://www.lottoresultados.com/resultados/animalitos/el-granjazo-granja-millonaria',
    useGranjaOficial: true
  },

  // 1 lotería nueva de frutas en TuAzar
  { id: 'fruita_gana', source: 'tuazar_frutas', url: 'https://resultados.tuazar.com/loteria/frutas/resultados' }
];

function getCaracasDateTime() {
  const ve = new Date(Date.now() - 4 * 60 * 60 * 1000);
  const y = ve.getUTCFullYear();
  const m = String(ve.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ve.getUTCDate()).padStart(2, '0');
  const hh = String(ve.getUTCHours()).padStart(2, '0');
  const mm = String(ve.getUTCMinutes()).padStart(2, '0');
  return {
    date: `${y}-${m}-${d}`,
    shortDateVE: `${d}/${m}/${String(y).slice(-2)}`,
    time: `${hh}:${mm}`
  };
}

function normalizeAnimalNum(rawNum, lotteryId = '') {
  const upper = String(rawNum || '').trim().toUpperCase();
  if (lotteryId === 'granja_millonaria') {
    const n = parseInt(upper, 10);
    if (!Number.isFinite(n) || n < 1 || n > 38) return null;
    return String(n).padStart(2, '0');
  }
  if (lotteryId === 'el_granjazo') {
    const n = parseInt(upper, 10);
    if (!Number.isFinite(n) || n < 1 || n > 76) return null;
    return String(n).padStart(2, '0');
  }
  if (upper === '0' || upper === '00' || upper === '0A' || upper === '0B') return upper;
  return upper.length === 1 ? upper.padStart(2, '0') : upper;
}

function extractTime24(rawLine) {
  const clean = String(rawLine || '').replace(/^#+\s*/, '').trim().toUpperCase();
  const match = clean.match(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\b/);
  if (!match) return null;
  const [, rawH, rawMin, meridiem] = match;
  const min = rawMin || '00';
  let hour = parseInt(rawH, 10);
  if (meridiem === 'PM' && hour < 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  return `${String(hour).padStart(2, '0')}:${min}`;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchHtmlDirect(targetUrl) {
  const res = await fetch(targetUrl, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'es-VE,es;q=0.9,en;q=0.8',
      'Cache-Control': 'no-cache'
    }
  });
  if (!res.ok) {
    console.warn(`HTTP ${res.status} directo en ${targetUrl}`);
    return '';
  }
  return await res.text();
}

async function fetchJinaRaw(targetUrl, extraHeaders = {}) {
  const jinaUrl = `https://r.jina.ai/${targetUrl}`;
  const res = await fetch(jinaUrl, {
    headers: {
      'Accept': 'text/plain',
      'X-No-Cache': 'true',
      ...extraHeaders
    }
  });
  if (!res.ok) {
    console.warn(`HTTP ${res.status} en Jina para ${targetUrl}`);
    return '';
  }
  return await res.text();
}

// Parser Oficial + Respaldo 365 para GM Animalitos (granja_millonaria) y GM Granjazo (el_granjazo)
async function fetchFromGranjaMillonariaOficial(shortDateVE) {
  const byLottery = {
    granja_millonaria: [],
    el_granjazo: []
  };

  // 1) Intento principal: granjamillonaria.com/hoy vía Jina esperando renderizado SPA
  let text = await fetchJinaRaw(GRANJA_OFICIAL_URL, {
    'X-Wait-For-Selector': 'img[alt*="0"], img[alt*="1"], img[alt*="2"], img[alt*="3"], img[alt*="4"], img[alt*="5"], img[alt*="6"], img[alt*="7"]',
    'X-Timeout': '20'
  });

  if (text && (!text.includes('00:00 AM Nro: 00000') || text.includes(shortDateVE))) {
    const dateIdx = text.lastIndexOf(shortDateVE);
    const relevantText = dateIdx !== -1 ? text.slice(dateIdx) : text;
    const lines = relevantText.split('\n').map((l) => l.trim()).filter(Boolean);

    let currentLottery = null;
    for (const line of lines) {
      if (line.includes('![GM Animalitos]')) {
        currentLottery = 'granja_millonaria';
        continue;
      }
      if (line.includes('![GM Granjazo]')) {
        currentLottery = 'el_granjazo';
        continue;
      }
      if (line.includes('Pendiente') || line.includes('00:00 AM') || line.includes('PRÓXIMO')) continue;

      // Formato renderizado: "1. ![10 Tigre](https://...) 09:00 AM Nro: 14431"
      const match = line.match(/!\[(\d{1,2})\s+([^\]]+)\]\([^)]+\)\s*(\d{1,2}:\d{2}\s*(?:AM|PM))/i);
      if (!match) continue;

      const [, rawNum, rawName, rawTime] = match;
      const drawTime = extractTime24(rawTime);
      if (!drawTime) continue;

      const detectedLottery = drawTime.endsWith(':30') ? 'el_granjazo' : 'granja_millonaria';
      const targetLottery = currentLottery || detectedLottery;
      const normalized = normalizeAnimalNum(rawNum, targetLottery);

      if (normalized !== null) {
        byLottery[targetLottery].push({
          lotteryId: targetLottery,
          drawTime,
          animalNum: normalized,
          animalName: rawName.trim()
        });
      }
    }
  }

  // 2) Respaldo secundario si granjamillonaria.com/hoy aún devolvió estado vacío (00:00 AM): resultados365.com
  if (byLottery.granja_millonaria.length === 0 || byLottery.el_granjazo.length === 0) {
    console.log('Consultando respaldo resultados365.com para Granja Millonaria y El Granjazo...');
    let r365 = await fetchHtmlDirect(RESULTADOS365_URL);
    if (!r365) r365 = await fetchJinaRaw(RESULTADOS365_URL);

    if (r365) {
      const plain = r365
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');

      // Extraer bloque "Granja Millonaria Resultados de Hoy ... Lotto Activo"
      if (byLottery.granja_millonaria.length === 0) {
        const gmBlock = plain.match(/Granja Millonaria Resultados de Hoy([\s\S]{1,1200}?)(?:Lotto Activo|Resultados de|$)/i);
        if (gmBlock) {
          const itemRegex = /(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ]+)\s+(\d{1,2}(?::\d{2})?\s*(?:Am|Pm|AM|PM))/g;
          let m;
          while ((m = itemRegex.exec(gmBlock[1])) !== null) {
            const drawTime = extractTime24(m[3]);
            const normalized = normalizeAnimalNum(m[1], 'granja_millonaria');
            if (drawTime && normalized !== null) {
              byLottery.granja_millonaria.push({
                lotteryId: 'granja_millonaria',
                drawTime,
                animalNum: normalized,
                animalName: m[2].trim()
              });
            }
          }
        }
      }

      // Extraer bloque "El Granjazo Resultados de Hoy ... Granja Millonaria"
      if (byLottery.el_granjazo.length === 0) {
        const gzBlock = plain.match(/El Granjazo Resultados de Hoy([\s\S]{1,1200}?)(?:Granja Millonaria Resultados|Lotto Activo|$)/i);
        if (gzBlock) {
          const itemRegex = /(\d{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ]+)\s+(\d{1,2}:\d{2}\s*(?:Am|Pm|AM|PM))/g;
          let m;
          while ((m = itemRegex.exec(gzBlock[1])) !== null) {
            const drawTime = extractTime24(m[3]);
            const normalized = normalizeAnimalNum(m[1], 'el_granjazo');
            if (drawTime && normalized !== null) {
              byLottery.el_granjazo.push({
                lotteryId: 'el_granjazo',
                drawTime,
                animalNum: normalized,
                animalName: m[2].trim()
              });
            }
          }
        }
      }
    }
  }

  return byLottery;
}

// Parser 1: LoteriaDeHoy
async function fetchFromLoteriaDeHoy(lotteryId, slug, dateStr) {
  const targetUrl = `https://loteriadehoy.com/animalito/${slug}/resultados/${dateStr}/`;
  let text = await fetchJinaRaw(targetUrl);

  if (!text) {
    await sleep(1000);
    text = await fetchJinaRaw(`https://loteriadehoy.com/animalito/${slug}/resultados/`);
  }

  const found = [];
  if (text) {
    const lines = text
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .filter((l) => l.length > 0 && l !== '-');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.startsWith('Quieres hacer publicidad')) break;

      const animalMatch = line.match(/^(00|0A|0B|[0-9]{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ0-9\s]+)$/);
      if (!animalMatch) continue;

      let drawTime = null;
      for (let offset = 1; offset <= 3; offset++) {
        const parsedTime = extractTime24(lines[i + offset] || '');
        if (parsedTime) {
          drawTime = parsedTime;
          break;
        }
      }

      const normalized = normalizeAnimalNum(animalMatch[1], lotteryId);
      if (drawTime && normalized !== null) {
        found.push({
          lotteryId,
          drawTime,
          animalNum: normalized,
          animalName: animalMatch[2].trim()
        });
      }
    }
  }

  return found;
}

// Parser 2: LottoResultados
async function fetchFromLottoResultados(lotteryId, targetUrl, dateStr) {
  let content = await fetchHtmlDirect(targetUrl);
  if (!content) {
    await sleep(2000);
    content = await fetchJinaRaw(targetUrl);
  }
  if (!content) return [];

  const foundMap = new Map();

  const altRegex = new RegExp(
    `Resultado\\s+(00|0A|0B|[0-9]{1,2})\\s+([A-Za-zÁÉÍÓÚáéíóúÑñ\\s]+?)\\s+de\\s+.+?\\s+el\\s+${dateStr}\\s+a\\s+las\\s+(\\d{1,2}:\\d{2})`,
    'gi'
  );
  let altMatch;
  while ((altMatch = altRegex.exec(content)) !== null) {
    const [, rawNum, rawName, rawTime] = altMatch;
    const [hh, mm] = rawTime.split(':');
    const drawTime = `${hh.padStart(2, '0')}:${mm}`;
    const normalized = normalizeAnimalNum(rawNum, lotteryId);
    if (normalized !== null) {
      foundMap.set(drawTime, {
        lotteryId,
        drawTime,
        animalNum: normalized,
        animalName: rawName.trim()
      });
    }
  }

  const plainText = content
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, '\n');

  const lines = plainText
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter((l) => l.length > 0 && l !== '-');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.includes('Resultados de Ayer') || line.includes('Resultados de la semana')) break;

    const drawTime = extractTime24(line);
    if (!drawTime || foundMap.has(drawTime)) continue;

    for (let offset = 1; offset <= 2; offset++) {
      const candidate = lines[i + offset] || '';
      const animalMatch = candidate.match(/^(00|0A|0B|[0-9]{1,2})\s+([A-Za-zÁÉÍÓÚáéíóúÑñ\s]+)$/);
      if (animalMatch) {
        const normalized = normalizeAnimalNum(animalMatch[1], lotteryId);
        if (normalized !== null) {
          foundMap.set(drawTime, {
            lotteryId,
            drawTime,
            animalNum: normalized,
            animalName: animalMatch[2].trim()
          });
        }
        break;
      }
    }
  }

  return Array.from(foundMap.values());
}

// Parser 3: TuAzar Frutas
async function fetchFromTuAzarFrutas(lotteryId, targetUrl) {
  const text = await fetchJinaRaw(targetUrl);
  if (!text) return [];

  const foundMap = new Map();
  const lines = text
    .split('\n')
    .map((l) => l.replace(/^#+\s*/, '').trim())
    .filter((l) => l.length > 0 && l !== '-');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('Operadora:')) break;

    const drawTime = extractTime24(line);
    if (!drawTime) continue;

    let fruitName = null;
    let fruitNum = null;

    for (let back = 1; back <= 5; back++) {
      const rawPrev = lines[i - back] || '';
      const imgMatch = rawPrev.match(/\/fruita_gana\/(00|[0-9]{1,2})\.png/i);
      if (imgMatch && fruitNum === null) {
        fruitNum = imgMatch[1];
        continue;
      }

      const cleanPrev = rawPrev.replace(/\*/g, '').replace(/-/g, '').trim();
      if (!cleanPrev || cleanPrev === 'Fruta' || cleanPrev === 'Fruita Gana') continue;

      if (!fruitName && /^[A-Za-zÁÉÍÓÚáéíóúÑñ\s]+$/.test(cleanPrev)) {
        fruitName = cleanPrev;
        continue;
      }
      if (fruitNum === null && /^(00|[0-9]{1,2})$/.test(cleanPrev)) {
        fruitNum = cleanPrev;
      }
    }

    const normalized = fruitNum !== null ? normalizeAnimalNum(fruitNum, lotteryId) : null;
    if (normalized !== null && fruitName) {
      foundMap.set(drawTime, {
        lotteryId,
        drawTime,
        animalNum: normalized,
        animalName: fruitName
      });
    }
  }

  return Array.from(foundMap.values());
}

async function run() {
  const { date: today, shortDateVE, time: currentTime } = getCaracasDateTime();
  fs.mkdirSync('historial', { recursive: true });

  let previous = { date: today, updatedAt: new Date().toISOString(), results: [] };

  if (fs.existsSync('resultados.json')) {
    try {
      const parsed = JSON.parse(fs.readFileSync('resultados.json', 'utf8'));
      if (parsed.date === today && Array.isArray(parsed.results)) {
        previous = parsed;
      } else if (parsed.date && parsed.date < today && Array.isArray(parsed.results) && parsed.results.length > 0) {
        const prevHistPath = path.join('historial', `${parsed.date}.json`);
        if (!fs.existsSync(prevHistPath)) {
          fs.writeFileSync(prevHistPath, JSON.stringify(parsed, null, 2), 'utf8');
        }
      }
    } catch {}
  }

  const map = new Map();
  for (const item of previous.results) {
    if (item.drawTime <= currentTime) {
      map.set(`${item.lotteryId}|${item.drawTime}`, item);
    }
  }

  // Consultamos la página oficial de Granja Millonaria + respaldo resultados365
  let granjaOficialCache = null;
  try {
    granjaOficialCache = await fetchFromGranjaMillonariaOficial(shortDateVE);
    console.log(
      `Oficial/Respaldo GranjaMillonaria: animalitos=${granjaOficialCache.granja_millonaria.length}, granjazo=${granjaOficialCache.el_granjazo.length}`
    );
  } catch (err) {
    console.warn('Error en granjamillonaria.com/hoy:', err.message);
  }

  for (const src of LOTTERY_SOURCES) {
    try {
      let items = [];
      if (src.source === 'loteriadehoy') {
        items = await fetchFromLoteriaDeHoy(src.id, src.slug, today);
      } else if (src.source === 'lottoresultados') {
        items = await fetchFromLottoResultados(src.id, src.url, today);
      } else if (src.source === 'tuazar_frutas') {
        items = await fetchFromTuAzarFrutas(src.id, src.url);
      }

      if (src.useGranjaOficial && granjaOficialCache && Array.isArray(granjaOficialCache[src.id])) {
        const mergedByTime = new Map();
        for (const it of items) mergedByTime.set(it.drawTime, it);
        for (const it of granjaOficialCache[src.id]) mergedByTime.set(it.drawTime, it);
        items = Array.from(mergedByTime.values());
      }

      const validItems = items.filter((item) => item.drawTime <= currentTime);
      console.log(`${src.id}: ${validItems.length} resultados válidos`);
      for (const item of validItems) {
        map.set(`${item.lotteryId}|${item.drawTime}`, item);
      }
    } catch (err) {
      console.warn(`Error en ${src.id}:`, err.message);
    }
  }

  const output = {
    date: today,
    updatedAt: new Date().toISOString(),
    results: Array.from(map.values())
  };

  const serialized = JSON.stringify(output, null, 2);
  fs.writeFileSync('resultados.json', serialized, 'utf8');
  fs.writeFileSync(path.join('historial', `${today}.json`), serialized, 'utf8');
  console.log(`Guardado resultados.json y historial/${today}.json con ${output.results.length} resultados totales.`);
}

run();
