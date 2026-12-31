// The printed report sheet: one A4 page per student, large readable text.
// This only draws what the report card screen has already loaded. It does not read or save anything.

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

export const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return n + (s[(v - 20) % 10] || s[v] || s[0])
}

// Promotion is decided once a year, in the third term
export const isThirdTerm = (term) => /third|3rd/i.test(term?.name || '')

const dateText = (d) => (d ? new Date(d).toLocaleDateString('en-GB') : '—')

const BORDER = '1px solid #9ca3af'
const cell = (extra = '') => `border:${BORDER};padding:3px 6px;${extra}`

// shownQuality: the affective / psychomotor ratings to print (the saved class ratings, or the automatic ones)
// managedBy: 'Principal' when the student's section is run by a Principal, otherwise 'Head Teacher'
export const sheetBodyHtml = ({ reportData, school, shownQuality, managedBy, comments }) => {
  const {
    student, grades, attendance, reportCard,
    totalObtainable, totalObtained, average,
    overallPosition, totalStudents,
    subjectPositions, subjectAverages, subjectHighest, subjectLowest,
    term, scoreConfig, gradeScale,
    traits, usePosition, useGrade, showSubjectPosition,
    showAffective, showPsychomotor,
  } = reportData

  const section = student?.classes?.section
  const headLabel = managedBy === 'Principal' ? "Principal's Comments" : "Head Teacher's Comments"
  const thirdTerm = isThirdTerm(term)
  const today = new Date().toLocaleDateString('en-GB')
  const affectiveTraits = (traits || []).filter(t => t.category === 'affective')
  const psychomotorSkills = (traits || []).filter(t => t.category === 'psychomotor')
  const fullName = [student?.first_name, student?.middle_name, student?.last_name].filter(Boolean).join(' ')

  const gradeColour = (g) => (g === 'A' ? '#15803d' : g === 'B' ? '#1d4ed8' : g === 'C' ? '#b45309' : '#dc2626')

  const gradesRows = (grades || []).map((grade, i) => `
    <tr style="background:${i % 2 === 0 ? '#ffffff' : '#f3f4f6'}">
      <td style="${cell('font-size:12.5px;font-weight:600')}">${esc(grade.subjects?.name || '')}</td>
      <td style="${cell('text-align:center;font-size:12px')}">${grade.ca1 ?? 0}</td>
      <td style="${cell('text-align:center;font-size:12px')}">${grade.ca2 ?? 0}</td>
      <td style="${cell('text-align:center;font-size:12px')}">${grade.exam_score ?? 0}</td>
      <td style="${cell('text-align:center;font-size:13px;font-weight:700;color:#1E3A8A')}">${grade.total ?? 0}</td>
      <td style="${cell('text-align:center;font-size:12px')}">${subjectAverages?.[grade.subject_id] ?? 0}</td>
      <td style="${cell('text-align:center;font-size:12px')}">${subjectHighest?.[grade.subject_id] ?? 0}</td>
      <td style="${cell('text-align:center;font-size:12px')}">${subjectLowest?.[grade.subject_id] ?? 0}</td>
      ${showSubjectPosition ? `<td style="${cell('text-align:center;font-size:12px')}">${ordinal(subjectPositions?.[grade.subject_id] || 1)}</td>` : ''}
      ${useGrade ? `<td style="${cell(`text-align:center;font-size:13px;font-weight:700;color:${gradeColour(grade.grade)}`)}">${esc(grade.grade ?? '—')}</td>` : ''}
      <td style="${cell('text-align:center;font-size:11px;white-space:nowrap')}">${esc(grade.remark ?? '—')}</td>
      <td style="${cell('width:46px')}"></td>
    </tr>`).join('')

  const traitRows = (list, pick) => list.map(trait => {
    const score = pick(trait)
    const ticks = [1, 2, 3, 4, 5].map(n =>
      `<td style="border:${BORDER};text-align:center;width:24px;font-size:13px;font-weight:700">${score >= n ? '✓' : ''}</td>`).join('')
    return `<tr><td style="border:${BORDER};padding:3px 6px;font-size:11.5px">${esc(trait.name)}</td>${ticks}</tr>`
  }).join('')

  const affectiveRows = traitRows(affectiveTraits, t => shownQuality?.trait_scores?.[t.id] || shownQuality?.[t.key] || 0)
  const psychomotorRows = traitRows(psychomotorSkills, t => shownQuality?.trait_scores?.[t.id] || 0)

  const traitHead = (title) => `
    <tr>
      <td style="background:#e5e7eb;font-weight:700;font-size:11px;padding:3px 6px;border:${BORDER};text-align:center">${title}</td>
      ${[1, 2, 3, 4, 5].map(n => `<td style="background:#e5e7eb;font-weight:700;font-size:11px;border:${BORDER};text-align:center">${n}</td>`).join('')}
    </tr>`

  const gradeKey = (gradeScale || []).map(g =>
    `<span style="margin-right:10px"><b>${esc(g.grade)}</b> ${esc(g.remark)} (${g.min}-${g.max})</span>`).join('')

  const th = (label, extra = '') =>
    `<th style="padding:4px 4px;border:1px solid #6b7280;font-size:10.5px;text-align:center;line-height:1.15;${extra}">${label}</th>`

  // The position stands out: one tall merged cell, big and bold
  const positionBox = usePosition ? `
    <tr>
      <td colspan="2" rowspan="2" style="border:2px solid #1E3A8A;background:#eef2ff;text-align:center;vertical-align:middle;padding:6px 4px">
        <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:#1E3A8A">POSITION IN CLASS</div>
        <div style="font-size:40px;font-weight:900;line-height:1.05;color:#1E3A8A">${ordinal(overallPosition)}</div>
        <div style="font-size:11.5px;font-weight:700;color:#374151">OUT OF ${totalStudents}</div>
      </td>
    </tr>
    <tr></tr>` : ''

  const promotionRow = thirdTerm ? `
    <tr>
      <td style="${cell('font-size:11px;font-weight:700')}">PROMOTION</td>
      <td style="${cell(`font-size:12px;text-align:center;font-weight:800;color:${reportCard?.promotion_status === 'Demoted' ? '#dc2626' : '#15803d'}`)}">${esc(reportCard?.promotion_status || 'Promoted')}</td>
    </tr>` : ''

  const logo = school?.logo_url
    ? `<img src="${esc(school.logo_url)}" style="width:68px;height:68px;object-fit:contain" />`
    : `<div style="width:68px;height:68px;border:1px solid #d1d5db;line-height:68px;font-size:10px;color:#9ca3af;text-align:center">LOGO</div>`

  const label = (text) => `<td style="${cell('font-size:11px;font-weight:700;width:38%')}">${text}</td>`
  const value = (text) => `<td style="${cell('font-size:12px')}">${text}</td>`
  const sectionTitle = (text, cols = 2) =>
    `<tr><td colspan="${cols}" style="background:#e5e7eb;font-weight:700;font-size:11px;padding:4px 6px;text-align:center;border:${BORDER}">${text}</td></tr>`

  return `
    <!-- HEADER -->
    <table style="width:100%;margin-bottom:4px">
      <tr>
        <td style="width:80px;text-align:center;vertical-align:middle">${logo}</td>
        <td style="text-align:center;vertical-align:middle">
          <div style="font-size:22px;font-weight:800;text-transform:uppercase;line-height:1.1">${esc(school?.name || 'School Name')}</div>
          <div style="font-size:12px;font-weight:600">(${esc(section || '')})</div>
          ${school?.address ? `<div style="font-size:11.5px">${esc(school.address)}</div>` : ''}
          ${school?.motto ? `<div style="font-size:11.5px;font-style:italic">Motto: ${esc(school.motto)}</div>` : ''}
        </td>
        <td style="width:80px"></td>
      </tr>
    </table>

    <!-- TITLE -->
    <div style="text-align:center;font-size:15px;font-weight:800;margin-bottom:5px;text-transform:uppercase;border-top:2px solid #1E3A8A;border-bottom:2px solid #1E3A8A;padding:2px 0">
      ${esc(student?.sessions?.name || '')} ${esc(term?.name || '')} REPORT SHEET
    </div>

    <!-- STUDENT | ATTENDANCE | SUMMARY -->
    <table style="width:100%;margin-bottom:5px">
      <tr>
        <td style="width:34%;vertical-align:top;padding:0 3px 0 0">
          <table style="width:100%">
            ${sectionTitle("STUDENT'S PERSONAL DATA")}
            <tr>${label('Name')}${value(`<b>${esc(fullName)}</b>`)}</tr>
            <tr>${label('Date Of Birth')}${value(dateText(student?.date_of_birth))}</tr>
            <tr>${label('Sex')}${value(esc(student?.gender || '—'))}</tr>
            <tr>${label('Class')}${value(esc(`${student?.classes?.name || ''}${student?.arms?.name ? ' ' + student.arms.name : ''}`))}</tr>
            <tr>${label('Admission No.')}${value(esc(student?.admission_number || '—'))}</tr>
          </table>
        </td>

        <td style="width:38%;vertical-align:top;padding:0 3px">
          <table style="width:100%">
            ${sectionTitle('ATTENDANCE', 3)}
            <tr>
              <td style="${cell('font-size:10.5px;text-align:center')}">No. of Times School Opened</td>
              <td style="${cell('font-size:10.5px;text-align:center')}">No. of Times Present</td>
              <td style="${cell('font-size:10.5px;text-align:center')}">No. of Times Absent</td>
            </tr>
            <tr>
              <td style="${cell('font-size:15px;text-align:center;font-weight:800')}">${attendance?.totalDays ?? 0}</td>
              <td style="${cell('font-size:15px;text-align:center;font-weight:800;color:#15803d')}">${attendance?.totalPresent ?? 0}</td>
              <td style="${cell('font-size:15px;text-align:center;font-weight:800;color:#dc2626')}">${(attendance?.totalDays ?? 0) - (attendance?.totalPresent ?? 0)}</td>
            </tr>
            ${sectionTitle('TERMINAL DURATION', 3)}
            <tr>
              <td style="${cell('font-size:10.5px;text-align:center')}">Term Begins</td>
              <td style="${cell('font-size:10.5px;text-align:center')}">Term Ends</td>
              <td style="${cell('font-size:10.5px;text-align:center')}">Next Term Begins</td>
            </tr>
            <tr>
              <td style="${cell('font-size:11.5px;text-align:center')}">${dateText(term?.start_date)}</td>
              <td style="${cell('font-size:11.5px;text-align:center')}">${dateText(term?.end_date)}</td>
              <td style="${cell('font-size:11.5px;text-align:center')}">${dateText(term?.next_term_begins)}</td>
            </tr>
          </table>
        </td>

        <td style="width:28%;vertical-align:top;padding:0 0 0 3px">
          <table style="width:100%">
            <tr>
              <td style="${cell('font-size:10.5px;font-weight:700')}">TOTAL SCORE OBTAINABLE</td>
              <td style="${cell('font-size:13px;text-align:center;font-weight:800')}">${totalObtainable}</td>
            </tr>
            <tr>
              <td style="${cell('font-size:10.5px;font-weight:700')}">TOTAL SCORE OBTAINED</td>
              <td style="${cell('font-size:13px;text-align:center;font-weight:800;color:#1E3A8A')}">${totalObtained}</td>
            </tr>
            <tr>
              <td style="${cell('font-size:10.5px;font-weight:700')}">AVERAGE PERCENTAGE</td>
              <td style="${cell('font-size:13px;text-align:center;font-weight:800')}">${average}</td>
            </tr>
            ${positionBox}
            ${promotionRow}
          </table>
        </td>
      </tr>
    </table>

    <!-- ACADEMIC PERFORMANCE -->
    <div style="font-size:12px;font-weight:800;text-align:center;background:#e5e7eb;padding:4px;border:${BORDER}">ACADEMIC PERFORMANCE</div>
    <table style="width:100%;margin-bottom:4px">
      <thead>
        <tr style="background:#1E3A8A;color:white">
          ${th('SUBJECT', 'text-align:left;width:24%;font-size:11.5px')}
          ${th(`CA<br>${scoreConfig?.max_ca1 ?? ''}`)}
          ${th(`CA<br>${scoreConfig?.max_ca2 ?? ''}`)}
          ${th(`EXAM<br>${scoreConfig?.max_exam ?? ''}`)}
          ${th('TOTAL<br>SCORE<br>100')}
          ${th('CLASS<br>AVERAGE')}
          ${th('HIGHEST<br>IN CLASS')}
          ${th('LOWEST<br>IN CLASS')}
          ${showSubjectPosition ? th('POSITION<br>IN SUBJECT') : ''}
          ${useGrade ? th('GRADE') : ''}
          ${th('REMARKS')}
          ${th('SIGN.')}
        </tr>
      </thead>
      <tbody>${gradesRows}</tbody>
    </table>

    <!-- KEYS TO RATING -->
    <div style="font-size:10.5px;border:${BORDER};padding:4px 7px;margin-bottom:4px"><b>KEYS TO RATING: </b>${gradeKey}</div>

    <!-- AFFECTIVE & PSYCHOMOTOR -->
    ${showAffective || showPsychomotor ? `
    <table style="width:100%;margin-bottom:5px">
      <tr>
        ${showAffective ? `
        <td style="width:${showPsychomotor ? '50%' : '100%'};vertical-align:top;padding-right:${showPsychomotor ? '4px' : '0'}">
          <table style="width:100%">${traitHead('AFFECTIVE TRAITS')}${affectiveRows}</table>
        </td>` : ''}
        ${showPsychomotor ? `
        <td style="width:${showAffective ? '50%' : '100%'};vertical-align:top">
          <table style="width:100%">
            ${traitHead('PSYCHOMOTOR SKILLS')}
            ${psychomotorRows}
            <tr>
              <td colspan="6" style="padding:2px 6px;border:${BORDER};font-size:10px">
                <b>KEYS:</b> 1 Very Poor &nbsp; 2 Poor &nbsp; 3 Fair &nbsp; 4 Good &nbsp; 5 Excellent
              </td>
            </tr>
          </table>
        </td>` : ''}
      </tr>
    </table>` : ''}

    <!-- COMMENTS + SCHOOL STAMP (the stamp box is one tall cell beside both comments) -->
    <table style="width:100%;margin-top:3px">
      <tr>
        <td style="${cell('font-size:12px;padding:5px 8px')}">
          <b>Class Teacher's Comments:</b> ${esc(comments?.teacher ?? reportCard?.teacher_remark) || '___________________________________'}
          &nbsp;&nbsp; <b>Sign.:</b> ________________
          &nbsp;&nbsp; <b>Date:</b> ${today}
        </td>
        <td rowspan="2" style="width:24%;${cell('font-size:11px;text-align:center;vertical-align:bottom;color:#6b7280')}">School Stamp</td>
      </tr>
      <tr>
        <td style="${cell('font-size:12px;padding:5px 8px')}">
          <b>${headLabel}:</b> ${esc(comments?.head ?? reportCard?.head_remark) || '___________________________________'}
          &nbsp;&nbsp; <b>Sign.:</b> ________________
          &nbsp;&nbsp; <b>Date:</b> ${today}
        </td>
      </tr>
    </table>`
}

// Several sheets in one print document. Every sheet is exactly one A4 page: text is large, and a sheet that
// still would not fit (for example a very long subject list) is shrunk just enough to fit, so a second page never appears.
export const buildPrintDocument = (bodies, title = 'Report Card') => `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(title)}</title>
  <style>
    * { margin:0; padding:0; box-sizing:border-box; -webkit-print-color-adjust:exact; print-color-adjust:exact; }
    body { font-family:Arial,Helvetica,sans-serif; font-size:12px; color:#111; }
    table { border-collapse:collapse; }
    @page { size:A4; margin:10mm; }
    .sheet { width:190mm; height:277mm; overflow:hidden; page-break-after:always; break-after:page; }
    .sheet:last-child { page-break-after:auto; break-after:auto; }
    .fit { transform-origin:top left; width:100%; }
    @media screen { body { background:#e5e7eb; padding:10px; } .sheet { background:white; margin:0 auto 12px; padding:0; } }
  </style>
  <script>
    function fitSheets() {
      var sheets = document.querySelectorAll('.sheet');
      for (var i = 0; i < sheets.length; i++) {
        var fit = sheets[i].querySelector('.fit');
        fit.style.transform = ''; fit.style.width = '100%';
        var room = sheets[i].clientHeight, need = fit.scrollHeight;
        if (need > room) {
          var s = room / need;
          fit.style.transform = 'scale(' + s + ')';
          fit.style.width = (100 / s) + '%';
        }
      }
    }
    window.addEventListener('load', fitSheets);
    window.addEventListener('beforeprint', fitSheets);
  </script>
</head>
<body>
${bodies.map(b => `<div class="sheet"><div class="fit">${b}</div></div>`).join('\n')}
</body>
</html>`