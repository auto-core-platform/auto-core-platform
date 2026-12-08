import { useNavigate } from 'react-router-dom'
import { useSiblingTasks } from '../hooks/useSiblingTasks'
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
  const siblings = useSiblingTasks({ taskId, orderId })
  const startNextTask = useStartNextTask()

  return (
    <>
      {justCompleted && (
        <TaskHandoffCard
          nextTask={siblings[0]}
          pending={startNextTask.pending}
          onStartNext={(nextId) => void startNextTask.startNext(nextId)}
          onToQueue={() => navigate('/mechanic/queue')}
        />
      )}
      <SiblingTasksCard siblings={siblings} />
    </>
  )
}
