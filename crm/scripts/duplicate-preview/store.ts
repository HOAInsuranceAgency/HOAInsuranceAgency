import { ReviewEngine, type PrivateCopy } from '../../amplify/functions/duplicates/review';
import { seed } from './examples';
export { InputError, latestPairReviews, type PrivateCopy } from '../../amplify/functions/duplicates/review';

export class ReviewStore extends ReviewEngine {
  constructor(path: string, copy?: PrivateCopy) {
    super(path, copy, seed);
  }
}
