import { useBoardActive, useWorkshopResources } from '@/api/workshop'

/** Both board queries with one combined loading/error state and a retry that reloads both. */
export function useWorkshopBoardData(date?: string) {
  const resourcesQuery = useWorkshopResources(date)
  const boardQuery = useBoardActive(date)
  const resourcesData = resourcesQuery.data
  const boardData = boardQuery.data

  return {
    resourcesData,
    boardData,
    isLoading: resourcesQuery.isLoading || boardQuery.isLoading,
    hasLoadError: (resourcesQuery.isError && !resourcesData) || (boardQuery.isError && !boardData),
    retryLoad: () => {
      void resourcesQuery.refetch()
      void boardQuery.refetch()
    },
  }
}
