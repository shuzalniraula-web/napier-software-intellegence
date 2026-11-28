export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      advantages_feedback: {
        Row: {
          created_at: string
          email: string
          feedback: Json
          id: string
          linkedin: string | null
        }
        Insert: {
          created_at?: string
          email: string
          feedback?: Json
          id?: string
          linkedin?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          feedback?: Json
          id?: string
          linkedin?: string | null
        }
        Relationships: []
      }
      pre_registration: {
        Row: {
          closing_thoughts: string | null
          company_size: string | null
          created_at: string
          dream_feature: string | null
          email: string | null
          first_name: string
          frustration: string | null
          hard_won_insight: string | null
          hardest_parts: string[]
          id: string
          knowledge_location: string | null
          linkedin: string | null
          role: string | null
          time_understanding_code: string | null
          would_use: string | null
          x_account: string | null
        }
        Insert: {
          closing_thoughts?: string | null
          company_size?: string | null
          created_at?: string
          dream_feature?: string | null
          email?: string | null
          first_name: string
          frustration?: string | null
          hard_won_insight?: string | null
          hardest_parts?: string[]
          id?: string
          knowledge_location?: string | null
          linkedin?: string | null
          role?: string | null
          time_understanding_code?: string | null
          would_use?: string | null
          x_account?: string | null
        }
        Update: {
          closing_thoughts?: string | null
          company_size?: string | null
          created_at?: string
          dream_feature?: string | null
          email?: string | null
          first_name?: string
          frustration?: string | null
          hard_won_insight?: string | null
          hardest_parts?: string[]
          id?: string
          knowledge_location?: string | null
          linkedin?: string | null
          role?: string | null
          time_understanding_code?: string | null
          would_use?: string | null
          x_account?: string | null
        }
        Relationships: []
      }
      pre_registrations: {
        Row: {
          closing_thoughts: string | null
          company_size: string | null
          created_at: string
          dream_feature: string | null
          email: string
          first_name: string
          frustration: string | null
          hardest_parts: string[]
          id: string
          role: string | null
          time_understanding_code: string | null
          would_use: string | null
        }
        Insert: {
          closing_thoughts?: string | null
          company_size?: string | null
          created_at?: string
          dream_feature?: string | null
          email: string
          first_name: string
          frustration?: string | null
          hardest_parts?: string[]
          id?: string
          role?: string | null
          time_understanding_code?: string | null
          would_use?: string | null
        }
        Update: {
          closing_thoughts?: string | null
          company_size?: string | null
          created_at?: string
          dream_feature?: string | null
          email?: string
          first_name?: string
          frustration?: string | null
          hardest_parts?: string[]
          id?: string
          role?: string | null
          time_understanding_code?: string | null
          would_use?: string | null
        }
        Relationships: []
      }
      repository_ingestions: {
        Row: {
          created_at: string
          id: string
          payload: Json | null
          provider: string
          provider_user_id: string
          provider_username: string | null
          repository_full_name: string
          status: string
        }
        Insert: {
          created_at?: string
          id?: string
          payload?: Json | null
          provider: string
          provider_user_id: string
          provider_username?: string | null
          repository_full_name: string
          status?: string
        }
        Update: {
          created_at?: string
          id?: string
          payload?: Json | null
          provider?: string
          provider_user_id?: string
          provider_username?: string | null
          repository_full_name?: string
          status?: string
        }
        Relationships: []
      }
      nykst_payment_submissions: {
        Row: {
          amount_npr: number
          created_at: string
          id: string
          payer_note: string | null
          plan: string
          provider: string
          review_note: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: string
          subscription_id: string
          transaction_reference: string
        }
        Insert: {
          amount_npr?: number
          created_at?: string
          id?: string
          payer_note?: string | null
          plan?: string
          provider?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          subscription_id: string
          transaction_reference: string
        }
        Update: {
          amount_npr?: number
          created_at?: string
          id?: string
          payer_note?: string | null
          plan?: string
          provider?: string
          review_note?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: string
          subscription_id?: string
          transaction_reference?: string
        }
        Relationships: [
          {
            foreignKeyName: "nykst_payment_submissions_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "nykst_subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      nykst_subscriptions: {
        Row: {
          active_until: string | null
          created_at: string
          id: string
          plan: string
          provider_user_id: string
          provider_username: string
          status: string
          updated_at: string
        }
        Insert: {
          active_until?: string | null
          created_at?: string
          id?: string
          plan?: string
          provider_user_id: string
          provider_username: string
          status?: string
          updated_at?: string
        }
        Update: {
          active_until?: string | null
          created_at?: string
          id?: string
          plan?: string
          provider_user_id?: string
          provider_username?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      team_workspace_code_drafts: {
        Row: {
          after_content: string
          before_content: string
          base_branch: string
          base_sha: string
          created_at: string
          created_by_github_login: string
          created_by_github_user_id: string
          diff: string
          id: string
          path: string
          prompt: string
          repository_full_name: string
          review_note: string | null
          review_status: string
          reviewed_by_github_login: string | null
          reviewed_by_github_user_id: string | null
          supersedes_draft_id: string | null
          updated_at: string
          workspace_id: string
        }
        Insert: {
          after_content: string
          before_content: string
          base_branch: string
          base_sha: string
          created_at?: string
          created_by_github_login: string
          created_by_github_user_id: string
          diff: string
          id?: string
          path: string
          prompt: string
          repository_full_name: string
          review_note?: string | null
          review_status?: string
          reviewed_by_github_login?: string | null
          reviewed_by_github_user_id?: string | null
          supersedes_draft_id?: string | null
          updated_at?: string
          workspace_id: string
        }
        Update: {
          after_content?: string
          before_content?: string
          base_branch?: string
          base_sha?: string
          created_at?: string
          created_by_github_login?: string
          created_by_github_user_id?: string
          diff?: string
          id?: string
          path?: string
          prompt?: string
          repository_full_name?: string
          review_note?: string | null
          review_status?: string
          reviewed_by_github_login?: string | null
          reviewed_by_github_user_id?: string | null
          supersedes_draft_id?: string | null
          updated_at?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_workspace_cowork_runs: {
        Row: {
          completed_at: string | null
          created_at: string
          created_by_github_login: string
          created_by_github_user_id: string
          evidence: Json
          id: string
          provider: string
          question: string
          report: string | null
          repository_names: string[]
          status: string
          summary: string | null
          workspace_id: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          created_by_github_login: string
          created_by_github_user_id: string
          evidence?: Json
          id?: string
          provider: string
          question: string
          report?: string | null
          repository_names: string[]
          status?: string
          summary?: string | null
          workspace_id: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          created_by_github_login?: string
          created_by_github_user_id?: string
          evidence?: Json
          id?: string
          provider?: string
          question?: string
          report?: string | null
          repository_names?: string[]
          status?: string
          summary?: string | null
          workspace_id?: string
        }
        Relationships: []
      }
      team_workspace_invites: {
        Row: {
          created_at: string
          created_by_github_user_id: string
          expires_at: string
          id: string
          revoked_at: string | null
          token_hash: string
          workspace_id: string
        }
        Insert: {
          created_at?: string
          created_by_github_user_id: string
          expires_at: string
          id?: string
          revoked_at?: string | null
          token_hash: string
          workspace_id: string
        }
        Update: {
          created_at?: string
          created_by_github_user_id?: string
          expires_at?: string
          id?: string
          revoked_at?: string | null
          token_hash?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_workspace_invites_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "team_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_workspace_members: {
        Row: {
          github_login: string
          github_user_id: string
          joined_at: string
          reports_to_github_user_id: string | null
          role: string
          team_name: string | null
          technical_lead: boolean
          updated_at: string
          workspace_id: string
        }
        Insert: {
          github_login: string
          github_user_id: string
          joined_at?: string
          reports_to_github_user_id?: string | null
          role?: string
          team_name?: string | null
          technical_lead?: boolean
          updated_at?: string
          workspace_id: string
        }
        Update: {
          github_login?: string
          github_user_id?: string
          joined_at?: string
          reports_to_github_user_id?: string | null
          role?: string
          team_name?: string | null
          technical_lead?: boolean
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_workspace_members_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "team_workspaces"
            referencedColumns: ["id"]
          }
        ]
      }
      team_workspace_member_audit: {
        Row: {
          changed_by_github_user_id: string
          created_at: string
          id: string
          next_reports_to_github_user_id: string | null
          next_role: string
          next_team_name: string | null
          next_technical_lead: boolean | null
          previous_reports_to_github_user_id: string | null
          previous_role: string | null
          previous_team_name: string | null
          previous_technical_lead: boolean | null
          target_github_user_id: string
          workspace_id: string
        }
        Insert: {
          changed_by_github_user_id: string
          created_at?: string
          id?: string
          next_reports_to_github_user_id?: string | null
          next_role: string
          next_team_name?: string | null
          next_technical_lead?: boolean | null
          previous_reports_to_github_user_id?: string | null
          previous_role?: string | null
          previous_team_name?: string | null
          previous_technical_lead?: boolean | null
          target_github_user_id: string
          workspace_id: string
        }
        Update: {
          changed_by_github_user_id?: string
          created_at?: string
          id?: string
          next_reports_to_github_user_id?: string | null
          next_role?: string
          next_team_name?: string | null
          next_technical_lead?: boolean | null
          previous_reports_to_github_user_id?: string | null
          previous_role?: string | null
          previous_team_name?: string | null
          previous_technical_lead?: boolean | null
          target_github_user_id?: string
          workspace_id?: string
        }
        Relationships: []
      }
      team_workspace_repositories: {
        Row: {
          added_at: string
          contributor_github_login: string
          contributor_github_user_id: string
          ingestion_id: string | null
          repository_full_name: string
          updated_at: string
          workspace_id: string
        }
        Insert: {
          added_at?: string
          contributor_github_login: string
          contributor_github_user_id: string
          ingestion_id?: string | null
          repository_full_name: string
          updated_at?: string
          workspace_id: string
        }
        Update: {
          added_at?: string
          contributor_github_login?: string
          contributor_github_user_id?: string
          ingestion_id?: string | null
          repository_full_name?: string
          updated_at?: string
          workspace_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "team_workspace_repositories_ingestion_id_fkey"
            columns: ["ingestion_id"]
            isOneToOne: false
            referencedRelation: "repository_ingestions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "team_workspace_repositories_workspace_id_fkey"
            columns: ["workspace_id"]
            isOneToOne: false
            referencedRelation: "team_workspaces"
            referencedColumns: ["id"]
          },
        ]
      }
      team_workspaces: {
        Row: {
          created_at: string
          created_by_github_login: string
          created_by_github_user_id: string
          id: string
          name: string
        }
        Insert: {
          created_at?: string
          created_by_github_login: string
          created_by_github_user_id: string
          id?: string
          name: string
        }
        Update: {
          created_at?: string
          created_by_github_login?: string
          created_by_github_user_id?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      production_signals: {
        Row: {
          created_at: string
          delivery_id: string
          event_type: string
          fingerprint: string
          id: string
          occurred_at: string
          payload: Json
          repository_full_name: string | null
          severity: string
          source: string
          summary: string
          title: string
        }
        Insert: {
          created_at?: string
          delivery_id: string
          event_type: string
          fingerprint: string
          id?: string
          occurred_at?: string
          payload?: Json
          repository_full_name?: string | null
          severity?: string
          source: string
          summary: string
          title: string
        }
        Update: {
          created_at?: string
          delivery_id?: string
          event_type?: string
          fingerprint?: string
          id?: string
          occurred_at?: string
          payload?: Json
          repository_full_name?: string | null
          severity?: string
          source?: string
          summary?: string
          title?: string
        }
        Relationships: []
      }
      root_cause_diagnoses: {
        Row: {
          confidence: string
          created_at: string
          dependencies: Json
          evidence: Json
          explanation: string
          id: string
          model_name: string | null
          model_provider: string | null
          recommended_next_steps: Json
          repository_full_name: string | null
          signal_id: string
          status: string
          title: string
        }
        Insert: {
          confidence?: string
          created_at?: string
          dependencies?: Json
          evidence?: Json
          explanation: string
          id?: string
          model_name?: string | null
          model_provider?: string | null
          recommended_next_steps?: Json
          repository_full_name?: string | null
          signal_id: string
          status?: string
          title: string
        }
        Update: {
          confidence?: string
          created_at?: string
          dependencies?: Json
          evidence?: Json
          explanation?: string
          id?: string
          model_name?: string | null
          model_provider?: string | null
          recommended_next_steps?: Json
          repository_full_name?: string | null
          signal_id?: string
          status?: string
          title?: string
        }
        Relationships: []
      }
      mcp_access_tokens: {
        Row: {
          created_at: string
          id: string
          label: string
          last_used_at: string | null
          provider: string
          provider_user_id: string
          provider_username: string
          revoked_at: string | null
          token_hash: string
          token_prefix: string
        }
        Insert: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          provider?: string
          provider_user_id: string
          provider_username: string
          revoked_at?: string | null
          token_hash: string
          token_prefix: string
        }
        Update: {
          created_at?: string
          id?: string
          label?: string
          last_used_at?: string | null
          provider?: string
          provider_user_id?: string
          provider_username?: string
          revoked_at?: string | null
          token_hash?: string
          token_prefix?: string
        }
        Relationships: []
      }
      user_ai_keys: {
        Row: {
          ai_provider: string
          api_base_url: string | null
          auth_provider: string
          created_at: string
          id: string
          key_ciphertext: string
          key_last4: string
          model_name: string | null
          provider_user_id: string
          updated_at: string
        }
        Insert: {
          ai_provider: string
          api_base_url?: string | null
          auth_provider?: string
          created_at?: string
          id?: string
          key_ciphertext: string
          key_last4: string
          model_name?: string | null
          provider_user_id: string
          updated_at?: string
        }
        Update: {
          ai_provider?: string
          api_base_url?: string | null
          auth_provider?: string
          created_at?: string
          id?: string
          key_ciphertext?: string
          key_last4?: string
          model_name?: string | null
          provider_user_id?: string
          updated_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      team_workspace_claim_cowork_lock: {
        Args: { p_github_user_id: string; p_run_id: string; p_workspace_id: string }
        Returns: boolean
      }
      team_workspace_issue_feed: {
        Args: { p_limit?: number; p_offset?: number; p_workspace_id: string }
        Returns: {
          author_login: string
          body: string
          contributor_github_login: string
          is_pull_request: boolean
          issue_id: string
          issue_number: string
          issue_updated_at: string
          labels: Json
          repository_full_name: string
          snapshot_created_at: string
          state: string
          title: string
          url: string
        }[]
      }
      team_workspace_release_cowork_lock: {
        Args: { p_github_user_id: string; p_run_id: string }
        Returns: undefined
      }
      team_workspace_shared_context: {
        Args: { p_repository_names?: string[] | null; p_workspace_id: string }
        Returns: {
          context: Json
          contributor_github_login: string
          repository_full_name: string
          snapshot_created_at: string
        }[]
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
