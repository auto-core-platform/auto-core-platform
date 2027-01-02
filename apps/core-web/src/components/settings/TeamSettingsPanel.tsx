import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import { TeamSettingsTab } from './TeamSettingsTab'
import { RolesPanel } from './roles/RolesPanel'
import { useRoleAdmin } from './roles/use-role-admin'

/** The team settings: the members, and the roles for those who may manage them (ADR-0034 §6). */
export function TeamSettingsPanel() {
  const { t } = useTranslation('settings')
  const { canManageRoles, roles, error, refetch } = useRoleAdmin()
  const [tab, setTab] = React.useState('members')

  if (!canManageRoles) return <TeamSettingsTab />

  return (
    <Tabs value={tab} onValueChange={setTab} className='space-y-4'>
      <TabsList>
        <TabsTrigger value='members'>{t('team.roles.membersTab')}</TabsTrigger>
        <TabsTrigger value='roles'>{t('team.roles.tab')}</TabsTrigger>
      </TabsList>
      <TabsContent value='members'>
        <TeamSettingsTab />
      </TabsContent>
      <TabsContent value='roles'>
        <RolesPanel roles={roles} error={error} onRetry={refetch} />
      </TabsContent>
    </Tabs>
  )
}
