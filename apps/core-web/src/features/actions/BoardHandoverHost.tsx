import { BoardHandoverDialog } from '@/pages/workshop/BoardHandoverDialog'
import { answerBoardHandover, useBoardHandoverPrompt } from './board-handover-prompt'

/** Mounted once in the app shell: shows the handover dialog for assignments started outside the board. */
export function BoardHandoverHost() {
  const request = useBoardHandoverPrompt()
  return (
    <BoardHandoverDialog
      request={request}
      onConfirm={answerBoardHandover}
      onCancel={() => answerBoardHandover(null)}
    />
  )
}
