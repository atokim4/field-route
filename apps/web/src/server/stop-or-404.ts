import { notFound } from 'next/navigation'
import { cache } from 'react'
import { stopDetail } from './dispatch.ts'
import { Refusal } from './errors.ts'
import { uuid } from './validate.ts'

export const stopOr404 = cache(async (id: string) => {
  if (!uuid(id)) notFound()
  try {
    return await stopDetail(id)
  } catch (error) {
    if (error instanceof Refusal) notFound()
    throw error
  }
})
