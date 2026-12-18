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
    PostgrestVersion: "17.2"
  }
  public: {
    Tables: {
      bills: {
        Row: {
          bill_date: string
          bill_number: string
          business_id: string
          created_at: string
          customer_id: string
          description: string
          due_date: string | null
          id: string
          notes: string | null
          request_key: string
          total_amount: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          bill_date?: string
          bill_number: string
          business_id: string
          created_at?: string
          customer_id: string
          description?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          request_key?: string
          total_amount: number
          updated_at?: string
        }
        Update: {
          bill_date?: string
          bill_number?: string
          business_id?: string
          created_at?: string
          customer_id?: string
          description?: string
          due_date?: string | null
          id?: string
          notes?: string | null
          request_key?: string
          total_amount?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "bills_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "bills_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bills_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customer_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "bills_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      business_members: {
        Row: {
          business_id: string
          created_at: string
          id: string
          member_role: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          business_id: string
          created_at?: string
          id?: string
          member_role?: string
          user_id: string
        }
        Update: {
          business_id?: string
          created_at?: string
          id?: string
          member_role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "business_members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "business_members_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      businesses: {
        Row: {
          created_at: string
          created_by: string
          currency_code: string
          id: string
          name: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by: string
          currency_code?: string
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          created_by?: string
          currency_code?: string
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      customers: {
        Row: {
          address: string | null
          business_id: string
          created_at: string
          id: string
          mobile: string
          name: string
          notes: string | null
          opening_balance: number
          updated_at: string
          whatsapp_number: string | null
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          business_id: string
          created_at?: string
          id?: string
          mobile?: string
          name: string
          notes?: string | null
          opening_balance?: number
          updated_at?: string
          whatsapp_number?: string | null
        }
        Update: {
          address?: string | null
          business_id?: string
          created_at?: string
          id?: string
          mobile?: string
          name?: string
          notes?: string | null
          opening_balance?: number
          updated_at?: string
          whatsapp_number?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "customers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          bill_id: string | null
          business_id: string
          correction_of: string | null
          created_at: string
          created_by: string
          customer_id: string
          id: string
          notes: string | null
          paid_at: string
          payment_method: string
          reference: string | null
          request_key: string
        }
        ComputedFields: never
        Insert: {
          amount: number
          bill_id?: string | null
          business_id: string
          correction_of?: string | null
          created_at?: string
          created_by: string
          customer_id: string
          id?: string
          notes?: string | null
          paid_at?: string
          payment_method?: string
          reference?: string | null
          request_key?: string
        }
        Update: {
          amount?: number
          bill_id?: string | null
          business_id?: string
          correction_of?: string | null
          created_at?: string
          created_by?: string
          customer_id?: string
          id?: string
          notes?: string | null
          paid_at?: string
          payment_method?: string
          reference?: string | null
          request_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "payments_bill_id_fkey"
            columns: ["bill_id"]
            isOneToOne: false
            referencedRelation: "bill_balances"
            referencedColumns: ["bill_id"]
          },
          {
            foreignKeyName: "payments_bill_id_fkey"
            columns: ["bill_id"]
            isOneToOne: false
            referencedRelation: "bills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "payments_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_correction_of_fkey"
            columns: ["correction_of"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customer_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "payments_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          display_name: string
          id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          id: string
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          display_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: []
      }
      whatsapp_accounts: {
        Row: {
          business_id: string
          phone_number_id: string
          whatsapp_business_account_id: string
          encrypted_access_token: string
          token_iv: string
          token_auth_tag: string
          display_phone_number: string | null
          created_at: string
          updated_at: string
        }
        Insert: {
          business_id: string
          phone_number_id: string
          whatsapp_business_account_id: string
          encrypted_access_token: string
          token_iv: string
          token_auth_tag: string
          display_phone_number?: string | null
          created_at?: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          phone_number_id?: string
          whatsapp_business_account_id?: string
          encrypted_access_token?: string
          token_iv?: string
          token_auth_tag?: string
          display_phone_number?: string | null
          created_at?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_accounts_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_inbound_messages: {
        Row: {
          body: string | null
          created_at: string
          from_number: string
          id: string
          message_type: string
          payload: NonNullable<Json>
          provider_message_id: string
          received_at: string
        }
        ComputedFields: never
        Insert: {
          body?: string | null
          created_at?: string
          from_number: string
          id?: string
          message_type: string
          payload: NonNullable<Json>
          provider_message_id: string
          received_at: string
        }
        Update: {
          body?: string | null
          created_at?: string
          from_number?: string
          id?: string
          message_type?: string
          payload?: NonNullable<Json>
          provider_message_id?: string
          received_at?: string
        }
        Relationships: []
      }
      whatsapp_messages: {
        Row: {
          accepted_at: string | null
          attempts: number
          bill_id: string | null
          business_id: string
          claimed_at: string | null
          created_at: string
          customer_id: string
          dedupe_key: string
          delivered_at: string | null
          failed_at: string | null
          id: string
          kind: string
          last_error: string | null
          message_preview: string
          next_attempt_at: string
          provider_message_id: string | null
          read_at: string | null
          recipient: string
          sent_at: string | null
          status: string
          status_history: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          attempts?: number
          bill_id?: string | null
          business_id: string
          claimed_at?: string | null
          created_at?: string
          customer_id: string
          dedupe_key: string
          delivered_at?: string | null
          failed_at?: string | null
          id?: string
          kind: string
          last_error?: string | null
          message_preview: string
          next_attempt_at?: string
          provider_message_id?: string | null
          read_at?: string | null
          recipient: string
          sent_at?: string | null
          status?: string
          status_history?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          accepted_at?: string | null
          attempts?: number
          bill_id?: string | null
          business_id?: string
          claimed_at?: string | null
          created_at?: string
          customer_id?: string
          dedupe_key?: string
          delivered_at?: string | null
          failed_at?: string | null
          id?: string
          kind?: string
          last_error?: string | null
          message_preview?: string
          next_attempt_at?: string
          provider_message_id?: string | null
          read_at?: string | null
          recipient?: string
          sent_at?: string | null
          status?: string
          status_history?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_messages_bill_id_fkey"
            columns: ["bill_id"]
            isOneToOne: false
            referencedRelation: "bill_balances"
            referencedColumns: ["bill_id"]
          },
          {
            foreignKeyName: "whatsapp_messages_bill_id_fkey"
            columns: ["bill_id"]
            isOneToOne: false
            referencedRelation: "bills"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "whatsapp_messages_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "whatsapp_messages_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customer_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "whatsapp_messages_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_settings: {
        Row: {
          business_id: string
          connected_phone_number: string | null
          connection_state: string
          created_at: string
          last_setup_error: string | null
          reminders_enabled: boolean
          template_language: string
          template_name: string
          template_status: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          business_id: string
          connected_phone_number?: string | null
          connection_state?: string
          created_at?: string
          last_setup_error?: string | null
          reminders_enabled?: boolean
          template_language?: string
          template_name?: string
          template_status?: string
          updated_at?: string
        }
        Update: {
          business_id?: string
          connected_phone_number?: string | null
          connection_state?: string
          created_at?: string
          last_setup_error?: string | null
          reminders_enabled?: boolean
          template_language?: string
          template_name?: string
          template_status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "whatsapp_settings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "whatsapp_settings_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: true
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
      whatsapp_webhook_events: {
        Row: {
          attempts: number
          delivery_id: string
          event: string
          id: string
          next_retry_at: string
          payload: NonNullable<Json>
          processed_at: string | null
          processing_error: string | null
          received_at: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          delivery_id: string
          event: string
          id?: string
          next_retry_at?: string
          payload: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
        }
        Update: {
          attempts?: number
          delivery_id?: string
          event?: string
          id?: string
          next_retry_at?: string
          payload?: NonNullable<Json>
          processed_at?: string | null
          processing_error?: string | null
          received_at?: string
        }
        Relationships: []
      }
    }
    Views: {
      bill_balances: {
        Row: {
          amount_received: number | null
          balance_due: number | null
          bill_date: string | null
          bill_id: string | null
          bill_number: string | null
          business_id: string | null
          created_at: string | null
          customer_id: string | null
          description: string | null
          due_date: string | null
          notes: string | null
          total_amount: number | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "bills_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "bills_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "bills_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customer_balances"
            referencedColumns: ["customer_id"]
          },
          {
            foreignKeyName: "bills_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      business_dashboard_summary: {
        Row: {
          bill_count: number | null
          business_id: string | null
          customer_count: number | null
          due_today_amount: number | null
          due_today_count: number | null
          overdue_amount: number | null
          overdue_count: number | null
          total_credit: number | null
          total_pending: number | null
          total_received: number | null
        }
        ComputedFields: never
        Relationships: []
      }
      customer_balances: {
        Row: {
          address: string | null
          balance_due: number | null
          business_id: string | null
          created_at: string | null
          customer_id: string | null
          mobile: string | null
          name: string | null
          opening_balance: number | null
          total_billed: number | null
          total_paid: number | null
          whatsapp_number: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "customers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "business_dashboard_summary"
            referencedColumns: ["business_id"]
          },
          {
            foreignKeyName: "customers_business_id_fkey"
            columns: ["business_id"]
            isOneToOne: false
            referencedRelation: "businesses"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      apply_whatsapp_status: {
        Args: {
          p_delivery_id?: string
          p_errors?: Json
          p_provider_message_id: string
          p_provider_timestamp: string
          p_status: string
        }
        Returns: boolean
      }
      claim_whatsapp_messages: {
        Args: { p_limit?: number; p_message_id?: string }
        Returns: {
          amount_due: number
          bill_id: string
          bill_number: string
          business_id: string
          business_name: string
          customer_id: string
          customer_name: string
          due_date: string
          id: string
          kind: string
          recipient: string
          template_language: string
          template_name: string
        }[]
      }
      create_bill_entry: {
        Args: {
          p_amount_received: number
          p_bill_date: string
          p_bill_number: string
          p_business_id: string
          p_customer_id: string
          p_description: string
          p_due_date: string
          p_notes: string
          p_payment_method: string
          p_request_key: string
          p_total_amount: number
        }
        Returns: string
      }
      create_business: { Args: { business_name: string }; Returns: string }
      is_business_creator: {
        Args: { target_business_id: string }
        Returns: boolean
      }
      is_business_member: {
        Args: { target_business_id: string }
        Returns: boolean
      }
      normalize_whatsapp_number: { Args: { raw: string }; Returns: string }
      queue_due_whatsapp_reminders: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      record_payment: {
        Args: {
          p_amount: number
          p_bill_id: string
          p_business_id: string
          p_customer_id: string
          p_notes: string
          p_paid_at: string
          p_payment_method: string
          p_request_key: string
        }
        Returns: string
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
