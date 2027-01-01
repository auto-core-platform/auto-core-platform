import {
  AliasNode,
  BinaryOperationNode,
  ColumnNode,
  IdentifierNode,
  OperationNodeTransformer,
  OperatorNode,
  ReferenceNode,
  SelectionNode,
  SelectQueryNode,
  TableNode,
  ValueNode,
  WhereNode,
  type AggregateFunctionNode,
  type FromNode,
  type FunctionNode,
  type JoinNode,
  type OperationNode,
  type RawNode,
  type SchemableIdentifierNode,
  type SelectModifierNode,
} from 'kysely';
import { isReadTable, readColumns } from './read-db.types.js';

/** A query that the read layer refuses. It is a programming error, never a user error. */
export class ReadQueryRefusedError extends Error {
  override readonly name = 'ReadQueryRefusedError';
}

/** Everything else is refused: writes, row locks, explain, set operations, `values` lists, JSON paths. */
const ALLOWED_NODES = new Set<OperationNode['kind']>([
  'AggregateFunctionNode',
  'AliasNode',
  'AndNode',
  'BinaryOperationNode',
  'CaseNode',
  'ColumnNode',
  'CommonTableExpressionNameNode',
  'CommonTableExpressionNode',
  'FromNode',
  'FunctionNode',
  'GroupByItemNode',
  'GroupByNode',
  'HavingNode',
  'IdentifierNode',
  'JoinNode',
  'LimitNode',
  'OnNode',
  'OperatorNode',
  'OrNode',
  'OrderByItemNode',
  'OrderByNode',
  'OverNode',
  'ParensNode',
  'PartitionByItemNode',
  'PartitionByNode',
  'PrimitiveValueListNode',
  'RawNode',
  'ReferenceNode',
  'SchemableIdentifierNode',
  'SelectAllNode',
  'SelectModifierNode',
  'SelectQueryNode',
  'SelectionNode',
  'TableNode',
  'UnaryOperationNode',
  'ValueListNode',
  'ValueNode',
  'WhenNode',
  'WhereNode',
]);

/** Free of side effects. Never add a function that runs SQL text or reads tables, e.g. `query_to_xml`. */
const ALLOWED_FUNCTIONS = new Set([
  'bool_or',
  'coalesce',
  'count',
  'date_part',
  'lead',
  'max',
  'min',
  'sum',
  'unnest',
  'width_bucket',
]);

/**
 * The only `sql` templates, as the text before, between and after their parts. Each one is a single expression: no
 * call, no list outside an array and no free text. Keep it so: a free comma after ON would add a table.
 */
const ALLOWED_SQL = new Set(
  [
    ['', ''], // sql.ref, sql.val and sql.lit
    ['', ' * ', ''],
    ['', '::timestamp[]'],
    ['array[', ', ', ']'],
    ['array[', ', ', '::float8]'],
  ].map((texts) => JSON.stringify(texts)),
);

/**
 * Checks a query and limits every table in it to one tenant.
 * `from t` becomes `from (select <listed columns> from t where tenant_id = $n) as t`. One form for FROM and for
 * every kind of join, so no outer join or OR can weaken the filter. PostgreSQL folds the subselect into the query.
 */
class TenantReadTransformer extends OperationNodeTransformer {
  readonly #tenantId: string;
  readonly #cteNames = new Set<string>();

  constructor(tenantId: string) {
    super();
    this.#tenantId = tenantId;
  }

  scope(query: SelectQueryNode): SelectQueryNode {
    const { with: withNode, ...rest } = query;
    if (withNode?.recursive) {
      throw new ReadQueryRefusedError('WITH RECURSIVE is not supported');
    }
    const expressions = withNode?.expressions.map((cte) => {
      const name = cte.name.table.table.identifier.name;
      if (!SelectQueryNode.is(cte.expression)) {
        throw new ReadQueryRefusedError(`WITH ${name} is not a select`);
      }
      if (isReadTable(name)) {
        throw new ReadQueryRefusedError(`WITH ${name} hides a table`);
      }
      const scoped = this.transformNode(cte);
      // Known only from here on: inside its own WITH item the name means the real table.
      this.#cteNames.add(name);
      return scoped;
    });
    const scoped = this.transformNode(rest);
    return expressions && withNode
      ? { ...scoped, with: { ...withNode, expressions } }
      : scoped;
  }

  protected override transformNodeImpl<T extends OperationNode>(node: T): T {
    if (!ALLOWED_NODES.has(node.kind)) {
      throw new ReadQueryRefusedError(`${node.kind} is not allowed`);
    }
    return super.transformNodeImpl(node);
  }

  protected override transformSelectQuery(
    node: SelectQueryNode,
  ): SelectQueryNode {
    // Only the outermost query may have a WITH, so a name cannot mean two things in one statement.
    if (node.with) throw new ReadQueryRefusedError('nested WITH');
    return super.transformSelectQuery(node);
  }

  protected override transformSelectModifier(
    node: SelectModifierNode,
  ): SelectModifierNode {
    // The others lock rows or add free SQL.
    if (node.modifier !== 'Distinct' || node.rawModifier) {
      throw new ReadQueryRefusedError('only the modifier DISTINCT is allowed');
    }
    return super.transformSelectModifier(node);
  }

  protected override transformFrom(node: FromNode): FromNode {
    return { ...node, froms: node.froms.map((from) => this.#source(from)) };
  }

  protected override transformJoin(node: JoinNode): JoinNode {
    return {
      ...node,
      table: this.#source(node.table),
      on: this.transformNode(node.on),
    };
  }

  protected override transformFunction(node: FunctionNode): FunctionNode {
    this.#assertFunction(node.func);
    return super.transformFunction(node);
  }

  protected override transformAggregateFunction(
    node: AggregateFunctionNode,
  ): AggregateFunctionNode {
    this.#assertFunction(node.func);
    return super.transformAggregateFunction(node);
  }

  protected override transformSchemableIdentifier(
    node: SchemableIdentifierNode,
  ): SchemableIdentifierNode {
    if (node.schema) throw new ReadQueryRefusedError('schema name');
    return super.transformSchemableIdentifier(node);
  }

  protected override transformRaw(node: RawNode): RawNode {
    if (!ALLOWED_SQL.has(JSON.stringify(node.sqlFragments))) {
      throw new ReadQueryRefusedError(
        `sql is not allowed: ${node.sqlFragments.join('?')}`,
      );
    }
    // From sql.id and sql.table: a bare name can be a table or a function.
    if (node.parameters.some((p) => IdentifierNode.is(p) || TableNode.is(p))) {
      throw new ReadQueryRefusedError('sql contains a name');
    }
    return super.transformRaw(node);
  }

  protected override transformAlias(node: AliasNode): AliasNode {
    this.#assertAlias(node);
    return super.transformAlias(node);
  }

  protected override transformBinaryOperation(
    node: BinaryOperationNode,
  ): BinaryOperationNode {
    if (!OperatorNode.is(node.operator)) {
      throw new ReadQueryRefusedError('operator is not plain');
    }
    return super.transformBinaryOperation(node);
  }

  #assertAlias(node: AliasNode): void {
    if (!IdentifierNode.is(node.alias)) {
      throw new ReadQueryRefusedError('alias is not a name');
    }
  }

  #assertFunction(name: string): void {
    if (!ALLOWED_FUNCTIONS.has(name)) {
      throw new ReadQueryRefusedError(`function ${name} is not allowed`);
    }
  }

  /** A source after FROM or JOIN: a listed table, an earlier WITH item or a subselect. */
  #source(node: OperationNode): OperationNode {
    if (AliasNode.is(node)) this.#assertAlias(node);
    const source = AliasNode.is(node) ? node.node : node;
    if (SelectQueryNode.is(source)) return this.transformNode(node);
    if (!TableNode.is(source)) {
      throw new ReadQueryRefusedError(`${source.kind} is not a table`);
    }
    const name = source.table.identifier.name;
    if (this.#cteNames.has(name)) return this.transformNode(node);
    if (!isReadTable(name)) {
      throw new ReadQueryRefusedError(`table ${name} is not listed`);
    }
    return AliasNode.create(
      {
        ...SelectQueryNode.createFrom([this.transformNode(source)]),
        selections: readColumns(name).map((column) =>
          SelectionNode.create(ReferenceNode.create(ColumnNode.create(column))),
        ),
        where: WhereNode.create(this.#tenantFilter()),
      } as SelectQueryNode,
      AliasNode.is(node) ? node.alias : IdentifierNode.create(name),
    );
  }

  #tenantFilter(): OperationNode {
    return BinaryOperationNode.create(
      ReferenceNode.create(ColumnNode.create('tenant_id')),
      OperatorNode.create('='),
      ValueNode.create(this.#tenantId),
    );
  }
}

export function scopeSelectToTenant(
  query: OperationNode,
  tenantId: string,
): SelectQueryNode {
  if (!SelectQueryNode.is(query)) {
    throw new ReadQueryRefusedError(`${query.kind} is not a select`);
  }
  return new TenantReadTransformer(tenantId).scope(query);
}
