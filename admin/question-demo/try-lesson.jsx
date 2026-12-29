import { Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogTitle, DialogDescription, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { Question } from './question'
import { useDemo } from './store'

export function TryLesson({ id }) {
  const { db } = useDemo()
  const q = db.bank.find((row) => row.id === id)
  if (!q) return null
  return (
    <Dialog>
      <DialogTrigger render={<Button type="button" variant="ghost" size="xs" />}>
        <Eye />
        试做
      </DialogTrigger>
      <DialogContent forceRenderBackdrop className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogTitle>随堂练习</DialogTitle>
        <DialogDescription className="sr-only">教师试做，不计入学生成绩。</DialogDescription>
        <Question key={q.id} q={q} tryExercise />
      </DialogContent>
    </Dialog>
  )
}
