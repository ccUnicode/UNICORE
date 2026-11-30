import {
  AfterQueryEvent,
  EntitySubscriberInterface,
  EventSubscriber,
  TransactionStartEvent,
} from 'typeorm';

@EventSubscriber()
export class PostgresQueryTimeoutSubscriber implements EntitySubscriberInterface {
  async afterTransactionStart({ queryRunner }: TransactionStartEvent) {
    // SET LOCAL keeps the timeout confined to this transaction on PgBouncer.
    await queryRunner.query("SET LOCAL statement_timeout = '25s'");
  }

  async afterQuery({ error, success, queryRunner }: AfterQueryEvent<unknown>) {
    if (
      success ||
      !(error instanceof Error) ||
      error.message !== 'Query read timeout'
    ) {
      return;
    }

    // pg's read timeout does not cancel the active statement. Closing the
    // client prevents the pool from handing an unfinished transaction to a caller.
    const client = (await queryRunner.connect()) as { end(): Promise<void> };
    await client.end();
  }
}
