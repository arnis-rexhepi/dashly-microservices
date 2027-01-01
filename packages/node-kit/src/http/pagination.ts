/** The shape of every paginated list a service returns. */
export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}
