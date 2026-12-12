import { describe, expect, it } from 'vitest'

import { findDuplicateEmployee } from '@/components/hr/employee-duplicate'
import type { Employee } from '@/api/employees'

const employee = (id: string, name: string, isActive: boolean) => ({ id, name, isActive }) as Employee

describe('findDuplicateEmployee', () => {
  const roster = [employee('1', 'Markus Huber', false), employee('2', 'Anna Berger', true)]

  it('matches ignoring case and surrounding whitespace', () => {
    expect(findDuplicateEmployee('  markus  HUBER ', roster)?.id).toBe('1')
  })

  it('prefers an active match over an inactive one', () => {
    expect(findDuplicateEmployee('Markus Huber', [...roster, employee('3', 'markus huber', true)])?.id).toBe('3')
  })

  it('returns null for a blank or unknown name', () => {
    expect(findDuplicateEmployee('   ', roster)).toBeNull()
    expect(findDuplicateEmployee('Markus Hub', roster)).toBeNull()
  })
})
