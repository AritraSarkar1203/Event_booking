import { logger } from '../../config/logger.js';
import { AuditRepository, type CreateAuditLogInput } from './audit.repository.js';

export class AuditService {
  constructor(private readonly auditRepo = new AuditRepository()) {}

  async record(input: CreateAuditLogInput): Promise<void> {
    try {
      await this.auditRepo.create(input);
    } catch (err) {
      // Audit failures are logged loudly without crashing the primary user flow
      logger.error({ err, action: input.action, entityId: input.entityId }, 'Failed to write audit log');
    }
  }
}
