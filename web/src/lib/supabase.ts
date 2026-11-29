import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export interface UserProfile {
  id: string
  email: string | null
  display_name: string | null
  avatar_url: string | null
  favorite_driver: string | null
  favorite_team: string | null
  created_at: string
  updated_at: string
}

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? ''
const supabasePublishableKey =
  (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() ?? ''

export const supabaseConfigured = Boolean(supabaseUrl && supabasePublishableKey)

export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(supabaseUrl, supabasePublishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
      },
    })
  : null
