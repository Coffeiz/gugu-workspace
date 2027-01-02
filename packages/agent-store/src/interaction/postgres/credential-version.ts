/** 使用数据库规范 JSON 绑定地址、槽位及已有密文，避免连接时区影响摘要。 */
export const mcpCredentialConfigurationVersionSql =
  "encode(sha256(convert_to((to_jsonb(server)-'created_at'-'updated_at')::text,'UTF8')),'hex')"
