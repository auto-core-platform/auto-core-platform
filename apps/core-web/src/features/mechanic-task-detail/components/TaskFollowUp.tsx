import { useNavigate } from 'react-router-dom'
import { pickNextTask, useSiblingTasks } from '../hooks/useSiblingTasks'
import { useStartNextTask } from '../hooks/useStartNextTask'
import { SiblingTasksCard } from './SiblingTasksCard'
import { TaskHandoffCard } from './TaskHandoffCard'

type TaskFollowUpProps = {
  taskId: string
  orderId: string
  justCompleted: boolean
}

/** Other open tasks of the same order, plus the one-tap handoff right after "Abschließen". */
export function TaskFollowUp({ taskId, orderId, justCompleted }: TaskFollowUpProps) {
  const navigate = useNavigate()
  const { siblings, ready } = useSiblingTasks({ taskId, orderId })
  const nextTask = pickNextTask(siblings)
  const startNextTask = useStartNextTask()

  return (
    <>
      {justCompleted && ready && (
        <TaskHandoffCard
          nextTask={nextTask}
          pending={startNextTask.pending}
          onStartNext={(nextId) => void startNextTask.startNext(nextId)}
          onToQueue={() => navigate('/mechanic/queue')}
        />
      )}
      <SiblingTasksCard siblings={justCompleted ? siblings.filter((s) => s !== nextTask) : siblings} />
    </>
  )
}
