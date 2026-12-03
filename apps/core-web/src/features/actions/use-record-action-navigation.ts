import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'

export function useRecordActionNavigation() {
  const navigate = useNavigate()
  const location = useLocation()
  const [, setSearchParams] = useSearchParams()
  return { navigate, location, setSearchParams }
}
