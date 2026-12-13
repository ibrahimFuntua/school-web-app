import TeacherLayout from '../../components/layout/TeacherLayout'
import ScoreSheetsView from '../../components/grades/ScoreSheetsView'

const ScoreSheetsPage = () => (
  <TeacherLayout>
    <ScoreSheetsView mode="teacher" />
  </TeacherLayout>
)

export default ScoreSheetsPage