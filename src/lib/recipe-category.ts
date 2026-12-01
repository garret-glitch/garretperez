// Derives a single browsing category for a recipe from its title + ingredients (no DB column needed).

export const RECIPE_CATEGORIES = [
  'Breakfast', 'Soups & Stews', 'Chicken & Turkey', 'Beef', 'Pork', 'Seafood',
  'Pasta & Italian', 'Mexican & Tex-Mex', 'Vegetarian', 'Sides', 'Snacks & Desserts', 'Other',
] as const
export type RecipeCategory = typeof RECIPE_CATEGORIES[number]

const T = (s: string) => new RegExp(s, 'i')
const BREAKFAST = T('breakfast|pancake|french toast|omelet|migas|overnight oats|huevos|biscuits and gravy|banana bread|avocado toast|chia pudding|cinnamon roll|shakshuka|parfait|egg casserole')
const SOUP = T('soup|chowder|\\bchili\\b|stew|pozole|minestrone|dumplings')
const DESSERT = T('cookie|brownie|\\bcrisp\\b|cobbler|krispie|\\bcake\\b|pecan pie|lemon bars|banana pudding|smoothie|deviled|pico de gallo|hummus|guacamole|queso dip')
const SIDE = T('mashed potatoes|brussels|green bean|cornbread|coleslaw|mac salad|honey roasted carrots|roasted sweet potatoes|creamed spinach|garlic bread|^fried rice$|corn on the cob|street corn|mexican rice|refried beans|caprese|elote pasta salad|loaded baked potatoes')
const MEXICAN = T('taco|fajita|enchilada|quesadilla|burrito|nacho|carnitas|carne asada|tinga|tamale|queso|chile con')
const PASTA = T('spaghetti|lasagna|ziti|alfredo|penne|mac and cheese|carbonara|cacio|tortellini|shells|gnocchi|noodle|fettuccine|linguine|lo mein|pad thai|scampi|bolognese|vodka|primavera|pasta|stroganoff|piccata|angel hair|parm')

const POULTRY = T('chicken|turkey')
const BEEF = T('\\bbeef\\b|steak|brisket|burger|meatloaf|sloppy|pot roast|philly|cheesesteak|shepherd')
const PORK = T('\\bpork\\b|\\bham\\b|sausage|\\bribs\\b|bacon|carnitas')
const SEAFOOD = T('shrimp|salmon|\\bfish\\b|tuna|\\bcod\\b|tilapia|\\bcrab\\b|clam|étouffée|etouffee')
const ANY_MEAT = T('chicken|turkey|\\bbeef\\b|steak|brisket|\\bpork\\b|\\bham\\b|sausage|bacon|\\bribs\\b|shrimp|salmon|\\bfish\\b|tuna|\\bcod\\b|tilapia|\\bcrab\\b|clam|lamb|pepperoni')

export function recipeCategory(title: string, ingredients: string[]): RecipeCategory {
  if (/chicken fried steak/i.test(title)) return 'Beef'
  if (/black bean burger/i.test(title)) return 'Vegetarian'
  if (BREAKFAST.test(title)) return 'Breakfast'
  if (SOUP.test(title)) return 'Soups & Stews'
  if (DESSERT.test(title)) return 'Snacks & Desserts'
  if (SIDE.test(title)) return 'Sides'
  if (MEXICAN.test(title)) return 'Mexican & Tex-Mex'
  if (PASTA.test(title)) return 'Pasta & Italian'
  // the main protein: look in the title first, then the ingredient list
  for (const hay of [title, ingredients.join(' ')]) {
    if (POULTRY.test(hay)) return 'Chicken & Turkey'
    if (BEEF.test(hay)) return 'Beef'
    if (PORK.test(hay)) return 'Pork'
    if (SEAFOOD.test(hay)) return 'Seafood'
  }
  if (!ANY_MEAT.test(`${title} ${ingredients.join(' ')}`)) return 'Vegetarian'
  return 'Other'
}
