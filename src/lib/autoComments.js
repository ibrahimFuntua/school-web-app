// Automatic class teacher and head comments for printing, worked out from each student's average.
// It uses the school's saved remark ranges (the class teacher's ranges for that class and term, and the head's ranges
// for the term). Where none are saved it uses the standard wording. Nothing is saved by printing.
import { isThirdTerm } from './reportSheet'

export const DEFAULT_TEACHER_RANGES = [
  { min: 75, max: 100, remark: 'Excellent performance, keep it up!' },
  { min: 60, max: 74, remark: 'Very good performance, try harder!' },
  { min: 50, max: 59, remark: 'Good performance, more effort needed.' },
  { min: 40, max: 49, remark: 'Fair performance, needs improvement.' },
  { min: 0, max: 39, remark: 'Poor performance, must try harder.' },
]

// The head's standard wording talks about promotion, which only belongs in the third term
export const DEFAULT_HEAD_RANGES_THIRD_TERM = [
  { min: 70, max: 100, remark: 'Excellent result. Promoted with Distinction.' },
  { min: 60, max: 69, remark: 'Good result. Promoted to next class.' },
  { min: 50, max: 59, remark: 'Satisfactory. Promoted to next class.' },
  { min: 40, max: 49, remark: 'Fair result. Promoted on Probation.' },
  { min: 0, max: 39, remark: 'Poor result. Recommended to repeat class.' },
]

export const DEFAULT_HEAD_RANGES_OTHER_TERMS = [
  { min: 70, max: 100, remark: 'Excellent result. Keep it up.' },
  { min: 60, max: 69, remark: 'Good result. Keep working hard.' },
  { min: 50, max: 59, remark: 'Satisfactory result. More effort is needed.' },
  { min: 40, max: 49, remark: 'Fair result. There is need for improvement.' },
  { min: 0, max: 39, remark: 'Poor result. Must work much harder.' },
]

// The remark whose range holds the average. An average between two ranges (for example 69.5) takes the range just below it.
export const pickRemark = (average, ranges) => {
  const a = Number(average) || 0
  const sorted = (ranges || [])
    .map(r => ({ min: Number(r.min), max: Number(r.max), remark: r.remark }))
    .sort((x, y) => y.min - x.min)
  if (sorted.length === 0) return ''
  const inside = sorted.find(r => a >= r.min && a <= r.max)
  if (inside) return inside.remark || ''
  const below = sorted.find(r => a >= r.min)
  return (below || sorted[sorted.length - 1]).remark || ''
}

const fromRows = (rows) => rows.map(r => ({ min: r.min_score, max: r.max_score, remark: r.remark }))

// rows: the school's remark_ranges for the term
export const commentsFor = ({ average, classId, term, rows }) => {
  const teacherRows = (rows || []).filter(r => r.range_type === 'teacher' && r.class_id === classId)
  const headRows = (rows || []).filter(r => r.range_type === 'headmaster')
  const teacherRanges = teacherRows.length > 0 ? fromRows(teacherRows) : DEFAULT_TEACHER_RANGES
  const headRanges = headRows.length > 0
    ? fromRows(headRows)
    : (isThirdTerm(term) ? DEFAULT_HEAD_RANGES_THIRD_TERM : DEFAULT_HEAD_RANGES_OTHER_TERMS)
  return { teacher: pickRemark(average, teacherRanges), head: pickRemark(average, headRanges) }
}