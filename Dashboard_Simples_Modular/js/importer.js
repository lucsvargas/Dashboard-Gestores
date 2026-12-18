/**
 * Leitor Offline de Planilhas Excel (.xlsx) e Pacotes (.zip) da Revvo / Premia
 * Suporta atividades de Quiz, Certificações Oficiais e coluna opcional de Nota Numérica do Quiz.
 */
window.BethaSimpleImporter = (function () {
  "use strict";

  function norm(str) {
    return String(str ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/\s+/g, " ")
      .trim();
  }

  function inferSkill(courseTitle, primaryVertical) {
    const t = norm(`${courseTitle} ${primaryVertical}`);
    if (["SEGURANCA DA INFORMACAO", "LGPD", "PROTECAO DE DADOS"].some((k) => t.includes(k))) return "Segurança & LGPD";
    if (["CONDUTA", "ETICA", "CONVIVENCIA", "ANTICORRUPCAO", "ASSEDIO", "DENUNCIA", "COMPLIANCE", "AQUI NAO"].some((k) => t.includes(k))) return "Ética & Compliance";
    if (["ESOCIAL", "FOLHA", "PESSOAL", "RECURSOS HUMANOS", "PONTO", "PONTUAL", "SERVIDOR", "RRA"].some((k) => t.includes(k))) return "Folha & eSocial";
    if (["SFINGE", "CONTABIL", "EQUIVALENCIA", "REINF", "SIM AM", "PPA", "LDO", "LOA", "ORCAMENTO", "PATRIMONIO", "CUSTOS", "TESOURARIA", "CONTROLADORIA", "CONVENIOS"].some((k) => t.includes(k))) return "Contábil & e-Sfinge";
    if (["CONTRATACAO ANUAL", "PNCP", "COMPRAS", "CONTRATOS", "LICITA", "DFD", "ALMOXARIFADO", "FROTAS", "OBRAS", "MONITOR"].some((k) => t.includes(k))) return "Compras & Contratos (PNCP)";
    if (["E NOTA", "ENOTA", "NOTA FISCAL", "ARRECADACAO", "TRIBUT", "ISS", "IPTU", "PROCURADORIA", "FISCAL", "SISOBRAS"].some((k) => t.includes(k))) return "Tributos & E-Nota";
    if (["COMERCIAL", "VENDAS", "CRM", "DEMONSTRAC", "MARKETING", "VENDO A BETHA"].some((k) => t.includes(k))) return "Comercial & CRM";
    if (/\b(BPM|IA|INTELIGENCIA ARTIFICIAL|TRANSPARENCIA|PNTP|FACIAL|IMPLANTACAO|MIGRACAO|STUDIO|NOPAPER|EXTENSOES|SCRIPT|RELATORIOS|SQL|ENGENHARIA|ORQUESTRADOR)\b/.test(t)) return "BPM, IA & Plataforma";
    if (["ATENDIMENTO", "SUPORTE", "CUSTOMER SUCCESS", "JIRA", "CIDADAO", "TIRA DUVIDAS"].some((k) => t.includes(k))) return "Atendimento & Suporte";
    if (["SAUDE", "SUS", "FARMACIA", "VACINA"].some((k) => t.includes(k))) return "Saúde Pública";
    if (["EDUCACAO", "ESCOLA", "CENSO", "PROFESSORES"].some((k) => t.includes(k))) return "Educação Escolar";
    if (["ONBOARDING", "JORNADA DE TRABALHO", "DIRETORIA", "NOVO CEO"].some((k) => t.includes(k))) return "Onboarding & Cultura";
    return "Institucional & Eventos";
  }

  async function inflateRaw(compressedBytes) {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();
    const buf = await new Response(ds.readable).arrayBuffer();
    return new Uint8Array(buf);
  }

  async function unzipBuffer(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const bytes = new Uint8Array(arrayBuffer);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error("Arquivo Excel/ZIP inválido.");
    const total = view.getUint16(eocd + 10, true);
    let ptr = view.getUint32(eocd + 16, true);
    const entries = new Map();
    const dec = new TextDecoder("utf-8");

    for (let e = 0; e < total; e++) {
      if (view.getUint32(ptr, true) !== 0x02014b50) break;
      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localOff = view.getUint32(ptr + 42, true);
      const name = dec.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
      ptr += 46 + nameLen + extraLen + commentLen;
      if (name.endsWith("/")) continue;
      const lNameLen = view.getUint16(localOff + 26, true);
      const lExtraLen = view.getUint16(localOff + 28, true);
      const start = localOff + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(start, start + compSize);
      entries.set(name, method === 8 ? await inflateRaw(slice) : slice);
    }
    return entries;
  }

  function colToIdx(ref) {
    let idx = 0;
    for (let i = 0; i < ref.length; i++) {
      const c = ref.charCodeAt(i);
      if (c >= 65 && c <= 90) idx = idx * 26 + (c - 64);
      else break;
    }
    return idx - 1;
  }

  async function parseXlsx(arrayBuffer) {
    const files = await unzipBuffer(arrayBuffer);
    const dec = new TextDecoder("utf-8");
    const parser = new DOMParser();
    const sst = [];
    if (files.has("xl/sharedStrings.xml")) {
      const doc = parser.parseFromString(dec.decode(files.get("xl/sharedStrings.xml")), "application/xml");
      const sis = doc.getElementsByTagName("si");
      for (let i = 0; i < sis.length; i++) {
        const ts = sis[i].getElementsByTagName("t");
        let s = "";
        for (let j = 0; j < ts.length; j++) s += ts[j].textContent || "";
        sst.push(s);
      }
    }
    const rels = new Map();
    if (files.has("xl/_rels/workbook.xml.rels")) {
      const doc = parser.parseFromString(dec.decode(files.get("xl/_rels/workbook.xml.rels")), "application/xml");
      const nodes = doc.getElementsByTagName("Relationship");
      for (let i = 0; i < nodes.length; i++) {
        let target = (nodes[i].getAttribute("Target") || "").replace(/^\/+/, "");
        if (!target.startsWith("xl/")) target = "xl/" + target;
        rels.set(nodes[i].getAttribute("Id"), target);
      }
    }
    const wb = parser.parseFromString(dec.decode(files.get("xl/workbook.xml")), "application/xml");
    const sheets = wb.getElementsByTagName("sheet");
    const out = {};
    for (let s = 0; s < sheets.length; s++) {
      const name = sheets[s].getAttribute("name") || `Sheet${s + 1}`;
      const rId = sheets[s].getAttribute("r:id") || sheets[s].getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id");
      const path = rels.get(rId) || `xl/worksheets/sheet${s + 1}.xml`;
      if (!files.has(path)) continue;
      const shDoc = parser.parseFromString(dec.decode(files.get(path)), "application/xml");
      const rows = shDoc.getElementsByTagName("row");
      const mat = [];
      for (let r = 0; r < rows.length; r++) {
        const cs = rows[r].getElementsByTagName("c");
        const arr = [];
        for (let c = 0; c < cs.length; c++) {
          const cell = cs[c];
          const idx = colToIdx(cell.getAttribute("r") || "");
          const t = cell.getAttribute("t") || "";
          let v = "";
          if (t === "inlineStr") {
            const tel = cell.getElementsByTagName("t")[0];
            v = tel ? tel.textContent : "";
          } else {
            const vel = cell.getElementsByTagName("v")[0];
            const raw = vel ? vel.textContent : "";
            v = t === "s" ? (sst[parseInt(raw, 10)] ?? "") : raw;
          }
          arr[idx >= 0 ? idx : c] = String(v).trim();
        }
        if (arr.some((x) => x)) mat.push(arr);
      }
      if (mat.length > 1) {
        const hdrs = mat[0].map((h, i) => h || `COL_${i}`);
        out[name] = mat.slice(1).map((row) => {
          const o = {};
          hdrs.forEach((h, i) => { o[h] = row[i] ?? ""; });
          return o;
        });
      } else {
        out[name] = [];
      }
    }
    return out;
  }

  function findCol(sample, cands) {
    if (!sample) return null;
    const map = new Map(Object.keys(sample).map((k) => [norm(k), k]));
    for (const c of cands) { if (map.has(norm(c))) return map.get(norm(c)); }
    for (const c of cands) {
      for (const [nk, ok] of map.entries()) { if (nk.includes(norm(c))) return ok; }
    }
    return null;
  }

  function parseOptionalGrade(rawVal) {
    if (rawVal === undefined || rawVal === null || String(rawVal).trim() === "") return null;
    const txt = String(rawVal).trim().replace(",", ".");
    const hasPct = txt.includes("%");
    const num = parseFloat(txt.replace(/[^0-9.]/g, ""));
    if (Number.isNaN(num)) return null;
    const scaled = (num > 0 && num <= 10 && !hasPct) ? num * 10 : num;
    return Math.max(0, Math.min(100, Math.round(scaled)));
  }

  async function parseProgress(file, roster, currentCatalog) {
    const sheets = await parseXlsx(await file.arrayBuffer());
    const rows = sheets["Progresso_Cursos"] || Object.values(sheets)[0] || [];
    if (!rows.length) throw new Error("Planilha vazia.");

    const cName = findCol(rows[0], ["COLABORADOR", "NOME"]);
    const cMail = findCol(rows[0], ["E-MAIL", "EMAIL"]);
    const cTitle = findCol(rows[0], ["NOME DO CURSO", "CURSO"]);
    const cId = findCol(rows[0], ["ID DO CURSO"]);
    const cSt = findCol(rows[0], ["STATUS"]);
    const cPr = findCol(rows[0], ["PROGRESSO"]);
    const cQuizGrade = findCol(rows[0], ["NOTA QUIZ", "NOTA DA PROVA", "NOTA AVALIACAO", "QUIZ SCORE"]);
    const cMIds = findCol(rows[0], ["IDS ATIVIDADES FALTANTES"]);
    const cMNames = findCol(rows[0], ["QUAIS ATIVIDADES FALTAM"]);

    const catById = new Map((currentCatalog || []).map((c) => [c.courseId, c]));
    const quizRegex = /\[(\d+)\]\s*([^;]*(?:quiz|question[aá]rio|prova|desafio|testando)[^;]*)/gi;

    const empMap = new Map(roster.map((r) => [r.id, { ...r, enrollments: [] }]));
    let count = 0;

    rows.forEach((r) => {
      const cid = parseInt(String(r[cId] || "-1").replace(/\.0$/, ""), 10);
      const missNamesStr = cMNames ? String(r[cMNames] || "").trim() : "";

      // Enriquecimento dinâmico de IDs de Quiz citados em 'Quais Atividades Faltam'
      if (!Number.isNaN(cid) && catById.has(cid) && missNamesStr) {
        const catCourse = catById.get(cid);
        let m;
        quizRegex.lastIndex = 0;
        while ((m = quizRegex.exec(missNamesStr)) !== null) {
          if (!catCourse.quizIds.includes(m[1])) catCourse.quizIds.push(m[1]);
        }
      }

      const em = cMail ? String(r[cMail] || "").toLowerCase().trim() : "";
      const nm = cName ? norm(r[cName]) : "";
      let member = roster.find((m) => m.email.toLowerCase() === em) || roster.find((m) => norm(m.name) === nm);
      if (!member && nm.split(" ").length >= 2) {
        const pts = nm.split(" ");
        member = roster.find((m) => {
          const mp = norm(m.name).split(" ");
          return pts[0] === mp[0] && pts[pts.length - 1] === mp[mp.length - 1];
        });
      }
      if (!member) return;
      count++;

      let p = parseFloat(String(r[cPr] || "0").replace("%", "").replace(",", ".")) || 0;
      if (p > 0 && p <= 1 && !String(r[cPr] || "").includes("%")) p *= 100;
      const missIds = String(r[cMIds] || "").split(/[;,]/).map((s) => s.replace(/\.0$/, "").trim()).filter((s) => s && s.toLowerCase() !== "nan");

      empMap.get(member.id).enrollments.push({
        courseId: cid,
        title: String(r[cTitle] || "").replace(/^Course:\s*/i, "").replace(/^"+|"+$/g, "").trim(),
        rawStatus: String(r[cSt] || "").trim(),
        progress: Math.round(p * 10) / 10,
        quizGrade: cQuizGrade ? parseOptionalGrade(r[cQuizGrade]) : null,
        missingIds: missIds,
        missingNames: missNamesStr
      });
    });

    if (!count) throw new Error("Nenhuma liderada da Marina encontrada na planilha.");
    return { employees: Array.from(empMap.values()), matchedRows: count };
  }

  async function parseCatalog(fileList) {
    const buffers = [];
    for (const f of Array.from(fileList)) {
      const b = await f.arrayBuffer();
      if (f.name.toLowerCase().endsWith(".zip")) {
        const z = await unzipBuffer(b);
        for (const [en, u8] of z.entries()) {
          if (/\.xlsx$/i.test(en)) buffers.push({ name: en.split("/").pop(), buf: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) });
        }
      } else if (f.name.toLowerCase().endsWith(".xlsx")) {
        buffers.push({ name: f.name, buf: b });
      }
    }
    const quizIdsSet = new Set();
    const acts = [];
    for (const item of buffers) {
      const m = item.name.match(/\((.*?)\)\.xlsx$/i);
      const vert = m ? m[1].trim() : item.name.replace(/\.xlsx$/i, "");
      const sh = await parseXlsx(item.buf);
      if (sh["Quiz"] && sh["Quiz"].length) {
        const ca = findCol(sh["Quiz"][0], ["ID DA ATIVIDADE"]);
        if (ca) sh["Quiz"].forEach((r) => quizIdsSet.add(String(r[ca] || "").replace(/\.0$/, "").trim()));
      }
      (sh["Atividades"] || []).forEach((r) => acts.push({ ...r, _v: vert }));
    }
    if (!acts.length) throw new Error("Nenhuma aba 'Atividades' encontrada.");
    const cId = findCol(acts[0], ["ID DO CURSO"]);
    const cNm = findCol(acts[0], ["NOME DO CURSO"]);
    const cAid = findCol(acts[0], ["ID DA ATIVIDADE"]);
    const cAnm = findCol(acts[0], ["NOME DA ATIVIDADE"]);
    const cTp = findCol(acts[0], ["TIPO"]);
    const cLk = findCol(acts[0], ["LINK DO CURSO"]);

    const map = new Map();
    acts.forEach((r) => {
      const cid = parseInt(String(r[cId] || "").replace(/\.0$/, ""), 10);
      if (Number.isNaN(cid)) return;
      if (!map.has(cid)) {
        map.set(cid, {
          courseId: cid,
          title: String(r[cNm] || "").replace(/^Course:\s*/i, "").replace(/^"+|"+$/g, "").trim(),
          verts: new Set(),
          link: cLk ? String(r[cLk] || "").trim() : "",
          amap: new Map()
        });
      }
      map.get(cid).verts.add(r._v);
      const aid = String(r[cAid] || "").replace(/\.0$/, "").trim();
      if (aid) map.get(cid).amap.set(aid, { id: aid, nm: String(r[cAnm] || ""), tp: String(r[cTp] || "") });
    });

    const out = [];
    for (const c of map.values()) {
      const vs = Array.from(c.verts).sort();
      const pv = vs.find((v) => v !== "Treinamentos gravados" && v !== "Eventos") || vs[0] || "Geral";
      const qIds = [], admIds = [];
      for (const a of c.amap.values()) {
        const an = norm(a.nm);
        if (a.tp === "Quiz" || quizIdsSet.has(a.id) || ["QUIZ", "QUESTIONARIO", "PROVA", "DESAFIO", "TESTANDO"].some((k) => an.includes(k))) qIds.push(a.id);
        else if (["Certificado", "Pesquisa / NPS"].includes(a.tp) || ["CERTIFICADO", "PESQUISA DE SATISFACAO", "PESQUISA DE SATSFACAO", "] NPS"].some((k) => an.includes(k))) admIds.push(a.id);
      }
      out.push({
        courseId: c.courseId,
        title: c.title,
        primaryVertical: pv,
        verticals: vs,
        skill: inferSkill(c.title, pv),
        link: c.link,
        quizIds: qIds,
        adminIds: admIds,
        isCertification: vs.includes("Certificação") || norm(c.title).includes("CERTIFICACAO"),
        isMandatory: vs.includes("Onboarding Betha") || [741, 769].includes(c.courseId),
        premiaQuestions: 0
      });
    }
    return out;
  }

  return { norm, inferSkill, parseProgress, parseCatalog };
})();
