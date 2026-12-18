/**
 * Betha People Analytics — Painel Executivo Simplificado (Equipe Marina)
 * REGRA ESTRITA DE DOMÍNIO:
 *  - O domínio de qualquer assunto e o Score Principal são determinados EXCLUSIVAMENTE
 *    por resultados positivos nos Quizzes (>= 70%) e aprovação nas Certificações Oficiais.
 *  - Cursos apenas assistidos (vídeos sem Quiz e sem Certificação) aparecem como "Só Aulas (S/ Prova)"
 *    e NÃO concedem domínio técnico.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "betha_marina_strict_quiz_cert_v9";
  const THEME_KEY = "betha_marina_theme_v9";
  const META = 70;

  const state = {
    dataset: null,
    empMap: new Map(),
    skills: [],
    teamLosango: [0, 0, 0, 0],
    focusedEmpId: null,
    skillQuery: "",
    skillFilter: "ALL", // "ALL" | "BUS1" | "GAP0" | "SAFE"
    personQuery: ""
  };

  function esc(str) {
    const d = document.createElement("div");
    d.textContent = str ?? "";
    return d.innerHTML;
  }

  function norm(str) {
    return String(str ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function initials(name) {
    const p = String(name || "").trim().split(/\s+/);
    return p.length > 1 ? (p[0][0] + p[p.length - 1][0]).toUpperCase() : p[0].slice(0, 2).toUpperCase();
  }

  function firstLast(name) {
    const p = String(name || "").trim().split(/\s+/);
    const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    return {
      first: cap(p[0] || ""),
      last: p.length > 1 ? cap(p[p.length - 1]) : "",
      short: p.length > 1 ? `${cap(p[0])} ${cap(p[p.length - 1])}` : cap(p[0] || "")
    };
  }

  function loadData() {
    document.documentElement.setAttribute("data-theme", localStorage.getItem(THEME_KEY) || "dark");
    try {
      const s = localStorage.getItem(STORAGE_KEY);
      if (s) {
        const parsed = JSON.parse(s);
        if (parsed && Array.isArray(parsed.employees) && Array.isArray(parsed.catalog)) {
          state.dataset = parsed;
          return;
        }
      }
    } catch (_) {}
    state.dataset = JSON.parse(JSON.stringify(window.BETHA_CLEAN_DATA));
  }

  function saveData() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.dataset)); } catch (_) {}
  }

  // Avalia resultado positivo de Quiz e Certificação de uma matrícula individual
  function evaluateCourseExams(enr, cat) {
    const isDone = norm(enr.rawStatus).includes("concluid") || enr.progress >= 100;
    const missSet = new Set((enr.missingIds || []).map(String));
    const admSet = new Set(((cat && cat.adminIds) || []).map(String));
    const qIds = ((cat && cat.quizIds) || []).map(String);
    const onlyAdminMissing = !isDone && missSet.size > 0 && admSet.size > 0 && Array.from(missSet).every((id) => admSet.has(id));

    let qTotal = 0;
    let qPositive = 0;

    if (typeof enr.quizGrade === "number") {
      // Se houver nota numérica explícita (0-100%), considera positivo >= 70%
      qTotal = Math.max(1, qIds.length);
      qPositive = enr.quizGrade >= META ? qTotal : 0;
    } else if (qIds.length > 0) {
      qTotal = qIds.length;
      qPositive = qIds.filter((qid) => !missSet.has(qid)).length;
    } else if (cat && (cat.premiaQuestions || 0) > 0) {
      qTotal = 1;
      qPositive = (isDone || onlyAdminMissing) ? 1 : 0;
    }

    const isOfficialCert = Boolean(cat && cat.isCertification);
    let certApproved = false;
    if (isOfficialCert) {
      const gradeOk = typeof enr.quizGrade === "number" ? enr.quizGrade >= META : true;
      const quizExamDone = qIds.length > 0 ? qIds.every((qid) => !missSet.has(qid)) : isDone;
      certApproved = gradeOk && (isDone || (quizExamDone && onlyAdminMissing));
    }

    return {
      isDone,
      onlyAdminMissing,
      qTotal,
      qPositive,
      isOfficialCert,
      certApproved
    };
  }

  function computeMetrics() {
    const catById = new Map(state.dataset.catalog.map((c) => [c.courseId, c]));
    const mandatoryIds = state.dataset.coreMandatoryIds || [];
    state.empMap.clear();

    // 1. Métricas Individuais
    state.dataset.employees.forEach((emp) => {
      const enrById = new Map((emp.enrollments || []).map((e) => [e.courseId, e]));
      const completedCourses = [];
      const inProgressCourses = [];

      let qTot = 0;
      let qPos = 0;
      let certsApprovedCount = 0;
      let certsEnrolledCount = 0;
      const approvedCertNames = [];

      (emp.enrollments || []).forEach((e) => {
        const cat = catById.get(e.courseId) || {};
        const ev = evaluateCourseExams(e, cat);

        qTot += ev.qTotal;
        qPos += ev.qPositive;

        if (ev.isOfficialCert) {
          certsEnrolledCount++;
          if (ev.certApproved) {
            certsApprovedCount++;
            approvedCertNames.push(cat.title || e.title);
          }
        }

        const item = {
          courseId: e.courseId,
          title: cat.title || e.title,
          skill: cat.skill || "Institucional & Eventos",
          isMandatory: mandatoryIds.includes(e.courseId),
          isCertification: ev.isOfficialCert,
          certApproved: ev.certApproved,
          qPositive: ev.qPositive,
          qTotal: ev.qTotal,
          progress: e.progress,
          onlyCert: ev.onlyAdminMissing
        };

        if (ev.isDone) completedCourses.push(item);
        else inProgressCourses.push(item);
      });

      // Controle informativo dos 13 Obrigatórios (separado da regra de domínio técnico)
      let mandDoneCount = 0;
      let mandProgSum = 0;
      const mandatoryMissingList = [];

      mandatoryIds.forEach((mid) => {
        const cat = catById.get(mid);
        const enr = enrById.get(mid);
        if (!enr) {
          mandatoryMissingList.push({
            courseId: mid,
            title: cat ? cat.title : `Curso ${mid}`,
            progress: 0,
            onlyCert: false,
            statusLabel: "Não iniciado (0%)"
          });
        } else {
          mandProgSum += enr.progress;
          const ev = evaluateCourseExams(enr, cat);
          if (ev.isDone) {
            mandDoneCount++;
          } else {
            mandatoryMissingList.push({
              courseId: mid,
              title: cat ? cat.title : enr.title,
              progress: enr.progress,
              onlyCert: ev.onlyAdminMissing,
              statusLabel: ev.onlyAdminMissing
                ? `Quizzes feitos • Falta emitir Certificado (${enr.progress}%)`
                : (ev.qTotal > 0 ? `Quizzes positivos: ${ev.qPositive}/${ev.qTotal} (${enr.progress}%)` : `Em andamento (${enr.progress}%)`)
            });
          }
        }
      });
      mandatoryMissingList.sort((a, b) => b.progress - a.progress);

      const mandTotal = mandatoryIds.length || 13;
      const mandMissingCount = mandTotal - mandDoneCount;
      const mandProgPct = Math.round(mandProgSum / mandTotal);

      // SCORE DE DOMÍNIO / ADERÊNCIA = 100% BASEADO EM QUIZZES POSITIVOS (60%) + CERTIFICAÇÕES APROVADAS (40%)
      const quizPct = qTot > 0 ? Math.round((qPos / qTot) * 100) : 0;
      const certScorePct = certsApprovedCount >= 1 ? 100 : 0;
      const adherenceScore = Math.round(0.60 * quizPct + 0.40 * certScorePct);

      state.empMap.set(emp.id, {
        emp,
        adherenceScore,
        quizPct,
        qPos,
        qTot,
        certsApprovedCount,
        certsEnrolledCount,
        approvedCertNames,
        certScorePct,
        mandTotal,
        mandDoneCount,
        mandMissingCount,
        mandProgPct,
        completedCourses,
        inProgressCourses,
        mandatoryMissingList,
        validatedSkills: [],
        videoOnlySkills: [],
        soleSkills: [],
        knowledgeGaps: [],
        losango: [adherenceScore, quizPct, certScorePct, 0]
      });
    });

    // 2. Mapa de Skills — DOMÍNIO VALIDADO SOMENTE POR QUIZ POSITIVO (>=70%) OU CERTIFICAÇÃO APROVADA
    const skillGroups = new Map();
    state.dataset.catalog.forEach((c) => {
      if (c.skill === "Institucional & Eventos") return;
      if (!skillGroups.has(c.skill)) skillGroups.set(c.skill, []);
      skillGroups.get(c.skill).push(c);
    });

    const skillsOut = [];
    for (const [skillName, courses] of skillGroups.entries()) {
      const cIds = new Set(courses.map((c) => c.courseId));
      const hasCertInCatalog = courses.some((c) => c.isCertification);
      const cells = [];
      const masters = [];
      const examPending = [];
      const videoOnly = [];
      let totalActive = 0;

      state.dataset.employees.forEach((emp) => {
        const st = state.empMap.get(emp.id);
        const rel = (emp.enrollments || []).filter((e) => cIds.has(e.courseId));

        if (rel.length === 0) {
          cells.push({ empId: emp.id, status: "NONE", label: "—", detail: "Sem avaliação iniciada" });
          return;
        }
        totalActive += rel.length;

        let skQPos = 0;
        let skQTot = 0;
        let skCertApproved = 0;
        let skCertEnrolled = 0;

        rel.forEach((e) => {
          const cat = catById.get(e.courseId) || {};
          const ev = evaluateCourseExams(e, cat);
          skQPos += ev.qPositive;
          skQTot += ev.qTotal;
          if (ev.isOfficialCert) {
            skCertEnrolled++;
            if (ev.certApproved) skCertApproved++;
          }
        });

        const skQuizPct = skQTot > 0 ? Math.round((skQPos / skQTot) * 100) : null;

        // REGRA ESTRITA DO USUÁRIO:
        // Domínio = Certificação Oficial Aprovada NA SKILL (skCertApproved >= 1)
        //           OU Resultado Positivo nos Quizzes DA SKILL (skQTot >= 1 e skQuizPct >= 70%)
        const isValidatedMaster = (skCertApproved >= 1) || (skQuizPct !== null && skQuizPct >= META && skQPos >= 1);

        if (isValidatedMaster) {
          st.validatedSkills.push(skillName);
          const proof = skCertApproved >= 1
            ? `Certificada${skQTot > 0 ? ` • Quiz ${skQuizPct}%` : ""}`
            : `Quiz ${skQPos}/${skQTot} (${skQuizPct}%)`;
          masters.push({ emp, proof, skQuizPct, skCertApproved });
          cells.push({
            empId: emp.id,
            status: "MASTER",
            isSole: false,
            label: skCertApproved >= 1 ? "✓ Certif." : `✓ Q:${skQuizPct}%`,
            detail: `Domínio validado (${proof})`
          });
        } else if (skQTot > 0 || skCertEnrolled > 0) {
          const pendLbl = skCertEnrolled > 0 && skQPos === 0 ? "Prova Pend." : `Quiz ${skQuizPct ?? 0}%`;
          examPending.push({ emp, pendLbl });
          cells.push({
            empId: emp.id,
            status: "EXAM_PENDING",
            isSole: false,
            label: pendLbl,
            detail: `Avaliação abaixo de 70% ou Prova de Certificação pendente (${skQPos}/${skQTot} quizzes)`
          });
        } else {
          // Só assistiu aulas gravadas sem Quiz nem Certificação -> NÃO DOMINA!
          st.videoOnlySkills.push(skillName);
          videoOnly.push({ emp });
          cells.push({
            empId: emp.id,
            status: "VIDEO_ONLY",
            isSole: false,
            label: "S/ Prova",
            detail: "Assistiu apenas aulas sem Quiz/Certificação (não valida domínio)"
          });
        }
      });

      if (totalActive === 0 && !["Saúde Pública", "Educação Escolar"].includes(skillName)) continue;

      const busFactor = masters.length;
      if (busFactor === 1) {
        const soleEmp = masters[0].emp;
        state.empMap.get(soleEmp.id).soleSkills.push(skillName);
        const targetCell = cells.find((c) => c.empId === soleEmp.id);
        if (targetCell) {
          targetCell.isSole = true;
          targetCell.label = "★ Única";
        }
      }

      skillsOut.push({
        skillName,
        coursesCount: courses.length,
        hasCertInCatalog,
        courseNames: courses.map((c) => c.title),
        busFactor,
        riskType: busFactor === 1 ? "BUS1" : (busFactor === 0 ? "GAP0" : "SAFE"),
        masters,
        examPending,
        videoOnly,
        cells
      });
    }

    const totalTrackedSkills = Math.max(1, skillsOut.length);

    // Finaliza Gaps de Avaliação/Certificação e 4º vértice do Losango (% de Skills Validadas ou Obrigatórios)
    state.dataset.employees.forEach((emp) => {
      const st = state.empMap.get(emp.id);
      const gaps = [];

      if (st.certsApprovedCount === 0) {
        gaps.push("Sem Certificação Oficial aprovada");
      }
      // Cursos iniciados com prova/quiz pendente
      st.inProgressCourses
        .filter((c) => c.isCertification || c.qTotal > c.qPositive)
        .forEach((c) => {
          if (c.isCertification) gaps.push(`Prova pendente: ${c.title}`);
          else gaps.push(`Quiz pendente: ${c.title} (${c.qPositive}/${c.qTotal})`);
        });
      // Skills onde assistiu só vídeos mas falta fazer a Certificação oficial da vertical
      st.videoOnlySkills.forEach((sk) => {
        gaps.push(`Validar Prova/Certif. em ${sk}`);
      });

      st.knowledgeGaps = gaps;
      // 4 Eixos do Losango: 1) Score Domínio, 2) Quizzes Positivos %, 3) Certificações %, 4) Obrigatórios %
      st.losango = [st.adherenceScore, st.quizPct, st.certScorePct, st.mandProgPct];
    });

    // Média da equipe no Losango
    const tLos = [0, 0, 0, 0];
    const nEmps = state.dataset.employees.length || 1;
    state.dataset.employees.forEach((e) => {
      const st = state.empMap.get(e.id);
      for (let i = 0; i < 4; i++) tLos[i] += st.losango[i];
    });
    state.teamLosango = tLos.map((v) => Math.round(v / nEmps));

    const order = { BUS1: 0, GAP0: 1, SAFE: 2 };
    skillsOut.sort((a, b) => order[a.riskType] - order[b.riskType] || b.masters.length - a.masters.length);
    state.skills = skillsOut;
  }

  function renderDiamondSVG(empId) {
    const cx = 175, cy = 118, R = 80;
    const dirs = [
      { dx: 0, dy: -1, lx: cx, ly: cy - R - 13, anc: "middle", lbl: "Score Domínio" },
      { dx: 1, dy: 0, lx: cx + R + 8, ly: cy + 3, anc: "start", lbl: "Quizzes (+)" },
      { dx: 0, dy: 1, lx: cx, ly: cy + R + 17, anc: "middle", lbl: "Certificações" },
      { dx: -1, dy: 0, lx: cx - R - 8, ly: cy + 3, anc: "end", lbl: "Obrigatórios" }
    ];
    const pt = (i, val) => {
      const r = (Math.max(0, Math.min(100, val)) / 100) * R;
      return `${(cx + dirs[i].dx * r).toFixed(1)},${(cy + dirs[i].dy * r).toFixed(1)}`;
    };
    const poly = (arr) => arr.map((v, i) => pt(i, v)).join(" ");

    const grids = [35, 70, 100].map((lvl) => {
      const isMeta = lvl === META;
      return `<polygon points="${poly([lvl, lvl, lvl, lvl])}" fill="${isMeta ? "rgba(245,158,11,0.06)" : "none"}"
               stroke="${isMeta ? "#f59e0b" : "rgba(148,163,184,0.22)"}"
               stroke-width="${isMeta ? "2" : "1"}" ${isMeta ? 'stroke-dasharray="5 3"' : ""} />`;
    }).join("");

    const axes = dirs.map((_, i) => `<line x1="${cx}" y1="${cy}" x2="${pt(i, 100).split(",")[0]}" y2="${pt(i, 100).split(",")[1]}" stroke="rgba(148,163,184,0.2)" />`).join("");

    const empSt = empId ? state.empMap.get(empId) : null;
    const activeVals = empSt ? empSt.losango : state.teamLosango;

    const teamPoly = `<polygon points="${poly(state.teamLosango)}" fill="${empSt ? "rgba(59,130,246,0.1)" : "rgba(59,130,246,0.24)"}" stroke="var(--blue)" stroke-width="${empSt ? "1.5" : "2.3"}" />`;
    const empPoly = empSt
      ? `<polygon points="${poly(empSt.losango)}" fill="rgba(16,185,129,0.25)" stroke="var(--green)" stroke-width="2.4" />`
      : "";

    const labels = dirs.map((d, i) =>
      `<text x="${d.lx}" y="${d.ly}" text-anchor="${d.anc}" fill="var(--text)" font-size="9.4" font-weight="700">${d.lbl} (${activeVals[i]}%)</text>`
    ).join("");

    return `${grids}${axes}${teamPoly}${empPoly}${labels}`;
  }

  function renderTopCards() {
    const emps = state.dataset.employees;
    const n = emps.length || 1;
    let sumScore = 0, metaCount = 0, sumMandDone = 0, sumMandMiss = 0, sumQuiz = 0, certCount = 0;

    emps.forEach((e) => {
      const st = state.empMap.get(e.id);
      sumScore += st.adherenceScore;
      if (st.adherenceScore >= META) metaCount++;
      sumMandDone += st.mandDoneCount;
      sumMandMiss += st.mandMissingCount;
      sumQuiz += st.quizPct;
      if (st.certsApprovedCount >= 1) certCount++;
    });

    const avgScore = Math.round(sumScore / n);
    const avgQuiz = Math.round(sumQuiz / n);
    const bus1Skills = state.skills.filter((s) => s.riskType === "BUS1");
    const gap0Skills = state.skills.filter((s) => s.riskType === "GAP0");

    document.getElementById("kpiScoreVal").textContent = `${avgScore}%`;
    document.getElementById("kpiScoreBar").style.width = `${avgScore}%`;
    document.getElementById("kpiScoreSub").textContent = `${metaCount} de ${n} atingiram ≥70% (60% Quiz + 40% Certif.)`;

    document.getElementById("kpiQuizVal").textContent = `${avgQuiz}%`;
    document.getElementById("kpiQuizBar").style.width = `${avgQuiz}%`;
    document.getElementById("kpiQuizSub").textContent = `${certCount} de ${n} com Certificação Oficial aprovada`;

    document.getElementById("kpiMandVal").textContent = `${sumMandDone} / ${sumMandDone + sumMandMiss}`;
    document.getElementById("kpiMandBar").style.width = `${Math.round((sumMandDone / Math.max(1, sumMandDone + sumMandMiss)) * 100)}%`;
    document.getElementById("kpiMandSub").textContent = `${sumMandMiss} obrigatórios faltantes no total da equipe`;

    document.getElementById("kpiBusVal").textContent = `${bus1Skills.length} única | ${gap0Skills.length} s/ prova`;
    document.getElementById("kpiBusSub").textContent = bus1Skills.length > 0
      ? `Concentrado em 1 pessoa: ${bus1Skills.map((s) => s.skillName).join(", ")}`
      : `${gap0Skills.length} verticais técnicas ainda sem prova/certificação aprovada`;
  }

  function renderNineBoxAndLosango() {
    const boxes = [
      { key: "2_0", title: "Certificada / Quiz Baixo", cls: "" },
      { key: "2_1", title: "Certificada (Quiz 40–69%)", cls: "nb-good" },
      { key: "2_2", title: "Domínio Validado (≥70%) ★", cls: "nb-star" },
      { key: "1_0", title: "Reforçar Provas", cls: "" },
      { key: "1_1", title: "Em Evolução (S/ Certif.)", cls: "" },
      { key: "1_2", title: "Bom Quiz / Falta Certificar", cls: "nb-good" },
      { key: "0_0", title: "Prioridade de Prova", cls: "nb-low" },
      { key: "0_1", title: "S/ Certif. & Quiz <70%", cls: "nb-low" },
      { key: "0_2", title: "Só Quiz Inicial", cls: "" }
    ];

    const mapBuckets = new Map(boxes.map((b) => [b.key, []]));
    state.dataset.employees.forEach((e) => {
      const st = state.empMap.get(e.id);
      const r = st.adherenceScore >= META ? 2 : (st.adherenceScore >= 45 ? 1 : 0);
      const c = st.quizPct >= META ? 2 : (st.quizPct >= 45 ? 1 : 0);
      mapBuckets.get(`${r}_${c}`).push(st);
    });

    document.getElementById("nineBoxGrid").innerHTML = boxes.map((b) => {
      const list = mapBuckets.get(b.key);
      const peopleHTML = list.length === 0
        ? `<span style="font-size:0.75rem;color:var(--text-muted);opacity:0.4;">—</span>`
        : list.map((st) => {
            const fl = firstLast(st.emp.name);
            const hasBus1 = st.soleSkills.length > 0;
            return `
              <button type="button" class="person-chip ${state.focusedEmpId === st.emp.id ? "active" : ""}"
                      data-emp-id="${esc(st.emp.id)}"
                      title="${esc(st.emp.name)} — Score Domínio: ${st.adherenceScore}% | Quizzes Positivos: ${st.quizPct}% | Certificações: ${st.certsApprovedCount}">
                <span>${hasBus1 ? "★ " : ""}${esc(fl.first)} ${esc(fl.last.charAt(0))}.</span>
                <small class="mono">${st.adherenceScore}%</small>
              </button>
            `;
          }).join("");

      return `
        <div class="nb-box ${b.cls}">
          <div class="nb-box-head">
            <span>${esc(b.title)}</span>
            <span class="mono">${list.length}</span>
          </div>
          <div class="nb-chips">${peopleHTML}</div>
        </div>
      `;
    }).join("");

    const sel = document.getElementById("losangoSelect");
    const curVal = state.focusedEmpId || "";
    sel.innerHTML = `<option value="">Média da Equipe</option>` +
      state.dataset.employees.map((e) => `<option value="${esc(e.id)}" ${curVal === e.id ? "selected" : ""}>${esc(firstLast(e.name).short)}</option>`).join("");

    document.getElementById("losangoSvg").innerHTML = renderDiamondSVG(state.focusedEmpId);
    const empLegend = document.getElementById("losangoEmpLegend");
    if (state.focusedEmpId && state.empMap.has(state.focusedEmpId)) {
      empLegend.classList.remove("hidden");
      empLegend.innerHTML = `<span style="color:var(--green);">● <strong>${esc(firstLast(state.empMap.get(state.focusedEmpId).emp.name).short)}</strong></span>`;
    } else {
      empLegend.classList.add("hidden");
    }

    // Diagnóstico objetivo de Bus Factor & Validação por Prova
    const bus1 = state.skills.filter((s) => s.riskType === "BUS1");
    const unvalidatedWithVideos = state.skills.filter((s) => s.riskType === "GAP0" && (s.videoOnly.length > 0 || s.examPending.length > 0));
    const bfBox = document.getElementById("busFactorAlertBox");

    if (bus1.length > 0) {
      const msg = bus1.map((s) => `<strong>${esc(firstLast(s.masters[0].emp.name).short)}</strong> é a única validada em <strong>${esc(s.skillName)}</strong>`).join("; ");
      bfBox.innerHTML = `<strong>⚠ Risco Bus Factor (Conhecimento Validado em 1 Pessoa)</strong><p>${msg}.</p>`;
    } else if (unvalidatedWithVideos.length > 0) {
      const names = unvalidatedWithVideos.map((s) => s.skillName).join(", ");
      bfBox.innerHTML = `
        <strong>⚠ Alerta de Validação Técnica (Aulas Vistas Sem Prova/Certificação)</strong>
        <p>Nos assuntos <strong>${esc(names)}</strong> há aulas gravadas assistidas na equipe, mas <strong>0 colaboradoras</strong> concluíram a Prova de Certificação ou Quiz ≥70% (ex.: <em>Prova Certificação Contábil</em> ainda pendente).</p>
      `;
    } else {
      bfBox.innerHTML = `<strong>✓ Domínio Validado e Distribuído</strong><p>Assuntos ativos possuem 2+ especialistas certificadas ou aprovadas em Quiz.</p>`;
    }
  }

  function renderSkillsMap() {
    const head = document.getElementById("skillsHead");
    const body = document.getElementById("skillsBody");

    head.innerHTML = `
      <tr>
        <th>Assunto / Vertical</th>
        <th>Validação &amp; Bus Factor</th>
        ${state.dataset.employees.map((e) => {
          const fl = firstLast(e.name);
          return `<th><div class="col-person-hdr" data-open-emp="${esc(e.id)}"><strong>${esc(fl.first)}</strong><span>${esc(fl.last)}</span></div></th>`;
        }).join("")}
      </tr>
    `;

    const q = norm(state.skillQuery);
    const filtered = state.skills.filter((s) => {
      if (state.skillFilter !== "ALL" && s.riskType !== state.skillFilter) return false;
      if (q && !norm(`${s.skillName} ${s.courseNames.join(" ")}`).includes(q)) return false;
      return true;
    });

    if (!filtered.length) {
      body.innerHTML = `<tr><td colspan="${state.dataset.employees.length + 2}" style="padding:2rem;color:var(--text-muted);">Nenhum assunto encontrado para este filtro.</td></tr>`;
      return;
    }

    body.innerHTML = filtered.map((s) => {
      let bfBadge = `<span class="pill pill-green">✓ ${s.busFactor} Validadas</span>`;
      if (s.riskType === "BUS1") {
        bfBadge = `<span class="pill pill-amber">★ Risco: Só ${esc(firstLast(s.masters[0].emp.name).short)}</span>`;
      } else if (s.riskType === "GAP0") {
        bfBadge = `<span class="pill pill-red">0 Validadas p/ Prova</span>`;
      }

      const cells = s.cells.map((c) => {
        if (c.status === "NONE") {
          return `<td><button type="button" class="sb-none" data-open-emp="${esc(c.empId)}" title="${esc(c.detail)}">—</button></td>`;
        }
        if (c.status === "MASTER") {
          const cls = c.isSole ? "sb-sole" : "sb-master";
          return `<td><button type="button" class="skill-badge-cell ${cls}" data-open-emp="${esc(c.empId)}" title="${esc(c.detail)}">${esc(c.label)}</button></td>`;
        }
        if (c.status === "EXAM_PENDING") {
          return `<td><button type="button" class="skill-badge-cell sb-exam-pend mono" data-open-emp="${esc(c.empId)}" title="${esc(c.detail)}">${esc(c.label)}</button></td>`;
        }
        return `<td><button type="button" class="skill-badge-cell sb-video-only" data-open-emp="${esc(c.empId)}" title="${esc(c.detail)}">Só Aulas</button></td>`;
      }).join("");

      return `
        <tr>
          <td class="skill-name-cell">
            <strong>${esc(s.skillName)}</strong>
            <span>${s.coursesCount} curso(s) ${s.hasCertInCatalog ? "• Possui Certificação" : "• Avaliado por Quiz"}</span>
          </td>
          <td>${bfBadge}</td>
          ${cells}
        </tr>
      `;
    }).join("");
  }

  function renderPeopleTable() {
    const tbody = document.getElementById("peopleBody");
    const q = norm(state.personQuery);

    const list = state.dataset.employees
      .map((e) => state.empMap.get(e.id))
      .filter((st) => {
        if (!q) return true;
        const hay = norm(`${st.emp.name} ${st.validatedSkills.join(" ")} ${st.completedCourses.map((c) => c.title).join(" ")} ${st.knowledgeGaps.join(" ")}`);
        return hay.includes(q);
      })
      .sort((a, b) => b.adherenceScore - a.adherenceScore || b.quizPct - a.quizPct);

    tbody.innerHTML = list.map((st) => {
      const scoreFill = st.adherenceScore >= META ? "fill-green" : (st.adherenceScore >= 50 ? "fill-blue" : "fill-amber");

      const domTags = st.validatedSkills.length > 0
        ? st.validatedSkills.map((sk) => {
            const isSole = st.soleSkills.includes(sk);
            return `<span class="course-tag ${isSole ? "pill-amber" : "ct-done"}" title="Comprovado por Quiz ≥70% ou Certificação">${isSole ? "★ " : "✓ "}${esc(sk)}</span>`;
          }).join("")
        : `<span class="score-sub">Nenhuma validada p/ prova</span>`;

      const donePreview = st.completedCourses.slice(0, 2)
        .map((c) => `<span class="course-tag pill-neutral" title="${esc(c.title)}">${esc(c.title)}</span>`)
        .join("");
      const moreDone = st.completedCourses.length > 2
        ? `<span class="course-tag ct-more">+${st.completedCourses.length - 2}</span>`
        : "";

      const gapsPreview = st.knowledgeGaps.slice(0, 2)
        .map((g) => `<span class="course-tag ct-gap" title="${esc(g)}">${esc(g)}</span>`)
        .join("");
      const moreGaps = st.knowledgeGaps.length > 2
        ? `<span class="course-tag ct-more">+${st.knowledgeGaps.length - 2}</span>`
        : "";

      return `
        <tr data-open-emp="${esc(st.emp.id)}">
          <td>
            <div class="person-cell">
              <div class="avatar mono">${esc(initials(st.emp.name))}</div>
              <div>
                <strong>${esc(st.emp.name)}</strong>
                <span>Quizzes Positivos: <strong>${st.qPos}/${st.qTot}</strong> • Certificações: <strong>${st.certsApprovedCount}</strong></span>
              </div>
            </div>
          </td>

          <td class="score-cell">
            <div class="score-row">
              <strong class="mono">${st.adherenceScore}%</strong>
              <div class="progress-track" style="flex:1;">
                <div class="progress-fill ${scoreFill}" style="width:${st.adherenceScore}%"></div>
              </div>
            </div>
            <div class="score-sub mono">Quiz ${st.quizPct}% • ${st.certsApprovedCount > 0 ? "Certificada ✓" : "Sem Certif."}</div>
          </td>

          <td>
            <div class="tag-list">${domTags}</div>
          </td>

          <td class="oblig-cell">
            <div class="oblig-pills mono">
              <span class="pill pill-green">${st.mandDoneCount} feitos</span>
              <span class="pill ${st.mandMissingCount > 0 ? "pill-red" : "pill-neutral"}">${st.mandMissingCount} faltam</span>
            </div>
            <div class="tag-list" style="margin-top:0.25rem;">${donePreview}${moreDone}</div>
          </td>

          <td>
            <div class="tag-list">${gapsPreview || '<span class="pill pill-green">Em dia</span>'}${moreGaps}</div>
          </td>
        </tr>
      `;
    }).join("");
  }

  function openPersonDrawer(empId) {
    const st = state.empMap.get(empId);
    if (!st) return;

    document.getElementById("drAvatar").textContent = initials(st.emp.name);
    document.getElementById("drName").textContent = st.emp.name;
    document.getElementById("drSub").textContent = `${st.emp.email} • Domínio avaliado exclusivamente por Quizzes & Certificações`;

    const badge = document.getElementById("drScoreBadge");
    badge.textContent = `Score ${st.adherenceScore}%`;
    badge.className = `pill mono ${st.adherenceScore >= META ? "pill-green" : "pill-amber"}`;

    document.getElementById("drPillars").innerHTML = `
      <div class="pillar-box">
        <span>Quizzes Positivos (60%)</span>
        <strong class="mono">${st.quizPct}%</strong>
        <small>${st.qPos} de ${st.qTot} aprovados</small>
      </div>
      <div class="pillar-box">
        <span>Certificações (40%)</span>
        <strong class="mono">${st.certScorePct}%</strong>
        <small>${st.certsApprovedCount > 0 ? `${st.certsApprovedCount} aprovada(s)` : "Nenhuma concluída"}</small>
      </div>
      <div class="pillar-box">
        <span>Obrigatórios (Info)</span>
        <strong class="mono">${st.mandDoneCount}/${st.mandTotal}</strong>
        <small>${st.mandMissingCount} faltantes</small>
      </div>
    `;

    const bfAlert = document.getElementById("drBusAlert");
    if (st.soleSkills.length > 0) {
      bfAlert.classList.remove("hidden");
      bfAlert.innerHTML = `<strong>★ Bus Factor = 1:</strong> Única pessoa da equipe com domínio validado por prova em <strong>${esc(st.soleSkills.join(", "))}</strong>.`;
    } else if (st.videoOnlySkills.length > 0) {
      bfAlert.classList.remove("hidden");
      bfAlert.innerHTML = `<strong>🎥 Aulas Sem Prova (${st.videoOnlySkills.length} assunto(s)):</strong> Assistiu aulas em <strong>${esc(st.videoOnlySkills.join(", "))}</strong>, mas precisa concluir o Quiz ou a Certificação da vertical para validar domínio.`;
    } else {
      bfAlert.classList.add("hidden");
    }

    // Assuntos Validados por Quiz/Certificação
    document.getElementById("drValidatedSkillsList").innerHTML = st.validatedSkills.length === 0
      ? `<p class="score-sub">Nenhum assunto validado por Quiz ≥70% ou Certificação ainda.</p>`
      : st.validatedSkills.map((sk) => `
          <div class="simple-course-item">
            <div>
              <strong>✓ ${esc(sk)}</strong>
              <span>Comprovado por resultado positivo em Quiz (≥70%) ou Certificação Oficial</span>
            </div>
            <span class="pill pill-green">Domina</span>
          </div>
        `).join("");

    document.getElementById("drDoneCount").textContent = `${st.completedCourses.length} concluído(s)`;
    document.getElementById("drDoneList").innerHTML = st.completedCourses.length === 0
      ? `<p class="score-sub">Nenhum treinamento 100% finalizado ainda.</p>`
      : st.completedCourses.map((c) => {
          const examTag = c.isCertification
            ? `<span class="pill pill-green mono">★ Certificação</span>`
            : (c.qTotal > 0 ? `<span class="pill pill-blue mono">Quiz ${c.qPositive}/${c.qTotal}</span>` : `<span class="pill pill-neutral mono">Só Aula</span>`);
          return `
            <div class="simple-course-item">
              <div>
                <strong>${esc(c.title)}</strong>
                <span>${esc(c.skill)} ${c.isMandatory ? "• Obrigatório" : "• Técnico"}</span>
              </div>
              ${examTag}
            </div>
          `;
        }).join("");

    document.getElementById("drMandMissCount").textContent = `${st.mandMissingCount} faltante(s) de ${st.mandTotal}`;
    document.getElementById("drMandMissList").innerHTML = st.mandatoryMissingList.length === 0
      ? `<p class="score-sub">Todos os 13 treinamentos obrigatórios foram concluídos!</p>`
      : st.mandatoryMissingList.map((m) => `
          <div class="simple-course-item">
            <div>
              <strong>${esc(m.title)}</strong>
              <span>${esc(m.statusLabel)}</span>
            </div>
            <span class="pill ${m.onlyCert ? "pill-blue" : (m.progress > 0 ? "pill-amber" : "pill-red")} mono">${m.progress}%</span>
          </div>
        `).join("");

    const extraGaps = st.inProgressCourses.filter((c) => !c.isMandatory);
    document.getElementById("drOtherGapsBlock").classList.toggle("hidden", extraGaps.length === 0);
    document.getElementById("drOtherGapsList").innerHTML = extraGaps.map((c) => `
      <div class="simple-course-item">
        <div>
          <strong>${esc(c.title)}</strong>
          <span>${esc(c.skill)} ${c.isCertification ? "• Prova de Certificação Pendente" : (c.qTotal > 0 ? `• Quiz ${c.qPositive}/${c.qTotal}` : "• Só Aulas")}</span>
        </div>
        <span class="pill ${c.isCertification ? "pill-red" : "pill-amber"} mono">${c.progress}%</span>
      </div>
    `).join("");

    document.getElementById("drawerOverlay").classList.remove("hidden");
    document.getElementById("personDrawer").classList.remove("hidden");
  }

  function closeDrawer() {
    document.getElementById("drawerOverlay").classList.add("hidden");
    document.getElementById("personDrawer").classList.add("hidden");
  }

  function exportCleanCSV() {
    const hdr = [
      "Colaboradora", "E-mail", "Score Dominio Quiz+Cert (%)", "Quizzes Positivos",
      "Taxa Quizzes (%)", "Certificacoes Aprovadas", "Assuntos que Domina (Quiz/Certif)",
      "Assuntos So Aula Sem Prova", "Obrigatorios Feitos (de 13)", "Obrigatorios Faltantes",
      "Gaps de Validacao"
    ].join(";");

    const rows = state.dataset.employees.map((e) => {
      const st = state.empMap.get(e.id);
      return [
        `"${e.name}"`,
        `"${e.email}"`,
        st.adherenceScore,
        `"${st.qPos}/${st.qTot}"`,
        st.quizPct,
        st.certsApprovedCount,
        `"${st.validatedSkills.join(" | ") || "Nenhum validado"}"`,
        `"${st.videoOnlySkills.join(" | ") || "Nenhum"}"`,
        st.mandDoneCount,
        st.mandMissingCount,
        `"${st.knowledgeGaps.join(" | ")}"`
      ].join(";");
    });

    const blob = new Blob(["\uFEFF" + [hdr, ...rows].join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "dominio_quizzes_certificacoes_equipe_marina.csv";
    a.click();
  }

  function renderAll() {
    computeMetrics();
    renderTopCards();
    renderNineBoxAndLosango();
    renderSkillsMap();
    renderPeopleTable();
  }

  function bindEvents() {
    document.getElementById("btnTheme").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      localStorage.setItem(THEME_KEY, next);
    });

    document.getElementById("btnExport").addEventListener("click", exportCleanCSV);
    document.getElementById("btnPrint").addEventListener("click", () => window.print());

    const nb = document.getElementById("nineBoxGrid");
    nb.addEventListener("mouseover", (e) => {
      const chip = e.target.closest("[data-emp-id]");
      if (chip) document.getElementById("losangoSvg").innerHTML = renderDiamondSVG(chip.dataset.empId);
    });
    nb.addEventListener("mouseleave", () => {
      document.getElementById("losangoSvg").innerHTML = renderDiamondSVG(state.focusedEmpId);
    });
    nb.addEventListener("click", (e) => {
      const chip = e.target.closest("[data-emp-id]");
      if (chip) {
        state.focusedEmpId = chip.dataset.empId;
        renderNineBoxAndLosango();
        openPersonDrawer(chip.dataset.empId);
      }
    });

    document.getElementById("losangoSelect").addEventListener("change", (e) => {
      state.focusedEmpId = e.target.value || null;
      renderNineBoxAndLosango();
    });

    document.getElementById("skillSearch").addEventListener("input", (e) => {
      state.skillQuery = e.target.value;
      renderSkillsMap();
    });
    document.getElementById("skillTabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sfilter]");
      if (!btn) return;
      state.skillFilter = btn.dataset.sfilter;
      document.querySelectorAll("#skillTabs .ftab").forEach((b) => b.classList.toggle("active", b === btn));
      renderSkillsMap();
    });

    document.getElementById("personSearch").addEventListener("input", (e) => {
      state.personQuery = e.target.value;
      renderPeopleTable();
    });

    document.body.addEventListener("click", (e) => {
      const trigger = e.target.closest("[data-open-emp]");
      if (trigger) openPersonDrawer(trigger.dataset.openEmp);
    });

    document.getElementById("btnCloseDrawer").addEventListener("click", closeDrawer);
    document.getElementById("drawerOverlay").addEventListener("click", closeDrawer);

    const modal = document.getElementById("uploadModal");
    const msg = document.getElementById("uploadMsg");
    document.getElementById("btnOpenUpload").addEventListener("click", () => {
      msg.classList.add("hidden");
      modal.classList.remove("hidden");
    });
    document.getElementById("btnCloseUpload").addEventListener("click", () => modal.classList.add("hidden"));

    const inCat = document.getElementById("inCatalog");
    const inProg = document.getElementById("inProgress");
    document.getElementById("slotCat").addEventListener("click", () => inCat.click());
    document.getElementById("slotProg").addEventListener("click", () => inProg.click());

    inCat.addEventListener("change", async (e) => {
      if (!e.target.files.length) return;
      msg.className = "pill pill-blue";
      msg.textContent = "Lendo catálogo de cursos...";
      try {
        state.dataset.catalog = await window.BethaSimpleImporter.parseCatalog(e.target.files);
        saveData();
        renderAll();
        msg.className = "pill pill-green";
        msg.textContent = `✓ Catálogo atualizado (${state.dataset.catalog.length} cursos)!`;
      } catch (err) {
        msg.className = "pill pill-red";
        msg.textContent = err.message;
      }
      inCat.value = "";
    });

    inProg.addEventListener("change", async (e) => {
      if (!e.target.files[0]) return;
      msg.className = "pill pill-blue";
      msg.textContent = "Lendo planilha de progresso e avaliações...";
      try {
        const res = await window.BethaSimpleImporter.parseProgress(e.target.files[0], state.dataset.officialRoster, state.dataset.catalog);
        state.dataset.employees = res.employees;
        saveData();
        renderAll();
        msg.className = "pill pill-green";
        msg.textContent = `✓ Progresso e quizzes atualizados (${res.matchedRows} registros)!`;
      } catch (err) {
        msg.className = "pill pill-red";
        msg.textContent = err.message;
      }
      inProg.value = "";
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeDrawer();
        modal.classList.add("hidden");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    loadData();
    bindEvents();
    renderAll();
  });
})();
