/**
 * Common bookmark category select component that automatically updates color when category changes
 */

import { useEffect } from 'react'
import { TreeSelect, Form, type FormInstance, type FormItemProps } from 'antd'
import formatBookmarkGroups, { type GroupNode } from './bookmark-group-tree-format.ts'
import { formItemLayout as defaultFormItemLayout } from '../../../common/form-layout'
import { isNewBookmarkId } from '../../../common/constants'
import type { BookmarkGroup, DataId } from '../../../common/bookmark-types'
import type { BookmarkFormValues } from '../../../types/bookmark-form'

const FormItem = Form.Item
const e = window.translate

interface Category extends BookmarkGroup {
  color?: string
  bookmarkGroupTree?: readonly Category[]
}

interface Props {
  bookmarkGroups?: readonly (Category | string)[]
  form: FormInstance<BookmarkFormValues>
  formItemLayout?: Pick<FormItemProps, 'labelCol' | 'wrapperCol'>
  name?: string
  onChange?: (categoryId: DataId) => void
  formData?: BookmarkFormValues
}

export default function BookmarkCategorySelect ({
  bookmarkGroups = [],
  form,
  formItemLayout = defaultFormItemLayout,
  name = 'category',
  onChange,
  formData = {}
}: Props) {
  const tree = formatBookmarkGroups(bookmarkGroups)

  // Watch for category field changes using Form.useWatch
  const categoryId = Form.useWatch<DataId | undefined>(name, form)

  // Find the selected category
  const findCategory = (groups: readonly (Category | string)[], id: DataId): Category | null => {
    for (const group of groups) {
      if (typeof group === 'string') continue
      if (group.id === id) {
        return group
      }
      if (group.bookmarkGroupTree && group.bookmarkGroupTree.length > 0) {
        const found = findCategory(group.bookmarkGroupTree, id)
        if (found) return found
      }
    }
    return null
  }

  // Watch for category field changes and update color accordingly
  // Only update color for NEW bookmarks (like the old forms)
  useEffect(() => {
    if (categoryId && isNewBookmarkId(formData.id)) {
      const category = findCategory(bookmarkGroups, categoryId)
      if (category && category.color) {
        form.setFieldsValue({
          color: category.color
        })
      }
    }
  }, [categoryId, bookmarkGroups, form, formData.id])

  const handleCategoryChange = (categoryId: DataId) => {
    const category = findCategory(bookmarkGroups, categoryId)

    // Only update the color field if the category has a color
    if (category && category.color) {
      form.setFieldsValue({
        color: category.color
      })
    }

    // Call the original onChange if provided
    if (onChange) {
      onChange(categoryId)
    }
  }

  return (
    <FormItem
      {...formItemLayout}
      label={e('bookmarkCategory')}
      name={name}
    >
      <TreeSelect<DataId, GroupNode>
        treeData={tree}
        treeDefaultExpandAll
        showSearch
        onChange={handleCategoryChange}
      />
    </FormItem>
  )
}
